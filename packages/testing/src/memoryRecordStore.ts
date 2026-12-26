import { Effect, Layer, PubSub, Stream } from "effect";
import {
  RecordStore,
  sameEnvelope,
  StaleRecord,
  type LocalRecord,
  type RecordId,
  type ServerRecord,
} from "@ichinichi/contracts";

const isPending = (record: LocalRecord) =>
  record.local !== null &&
  record.incoming === null &&
  !sameEnvelope(record.local, record.base?.envelope ?? null);

const blank = (recordId: RecordId): LocalRecord => ({
  recordId,
  revision: 0,
  local: null,
  base: null,
  incoming: null,
  inFlight: null,
});

export const layer = Layer.effect(
  RecordStore,
  Effect.gen(function* () {
    const records = new Map<RecordId, LocalRecord>();
    const bus = yield* PubSub.unbounded<RecordId>();
    let cursor: string | null = null;

    // Each change is one synchronous step, so no other fiber can see half of it.
    function update(record: LocalRecord, change: Partial<LocalRecord>): LocalRecord {
      const next = { ...record, ...change, revision: record.revision + 1 };
      records.set(record.recordId, next);
      return next;
    }

    function receiveOne(server: ServerRecord): boolean {
      const record = records.get(server.recordId) ?? blank(server.recordId);
      const newest = Math.max(record.base?.seq ?? 0, record.incoming?.seq ?? 0);
      if (server.seq <= newest) return false;
      const isOurs =
        sameEnvelope(server.envelope, record.inFlight) ||
        sameEnvelope(server.envelope, record.local);
      update(
        record,
        isOurs
          ? { base: server, incoming: null, inFlight: null }
          : { incoming: server, inFlight: null },
      );
      return true;
    }

    const changeIfFresh = Effect.fnUntraced(function* (
      recordId: RecordId,
      expectedRevision: number,
      change: (record: LocalRecord) => Partial<LocalRecord> | null,
    ) {
      const record = records.get(recordId) ?? blank(recordId);
      const changed = record.revision === expectedRevision ? change(record) : null;
      if (!changed) return yield* new StaleRecord();
      const next = update(record, changed);
      yield* PubSub.publish(bus, recordId);
      return next;
    });

    return RecordStore.of({
      get: (recordId) => Effect.sync(() => records.get(recordId) ?? null),
      list: Effect.sync(() => [...records.values()]),
      damaged: Effect.succeed([]),
      listPending: Effect.sync(() =>
        [...records.values()].filter(isPending).map((record) => record.recordId),
      ),

      writeLocal: (recordId, local, expected) =>
        changeIfFresh(recordId, expected, () => ({ local })),
      absorbIncoming: (recordId, local, expected) =>
        changeIfFresh(
          recordId,
          expected,
          ({ incoming }) => incoming && { local, base: incoming, incoming: null },
        ),

      receive: Effect.fnUntraced(function* (incoming, nextCursor) {
        const changed = incoming.filter(receiveOne).map((record) => record.recordId);
        if (nextCursor !== undefined) cursor = nextCursor;
        yield* PubSub.publishAll(bus, changed);
      }),

      startPush: (recordId) =>
        Effect.sync(() => {
          const record = records.get(recordId);
          const envelope = record && isPending(record) ? (record.inFlight ?? record.local) : null;
          if (!record || !envelope) return null;
          if (!record.inFlight) update(record, { inFlight: envelope });
          return { recordId, baseSeq: record.base?.seq ?? 0, envelope };
        }),

      abandonPush: (recordId, envelope) =>
        Effect.sync(() => {
          const record = records.get(recordId);
          if (record?.inFlight && sameEnvelope(record.inFlight, envelope)) {
            update(record, { inFlight: null });
          }
        }),

      settlePush: Effect.fnUntraced(function* (pushed) {
        const record = records.get(pushed.recordId);
        if (!record || pushed.seq <= (record.base?.seq ?? 0)) return;
        const isSuperseded = record.incoming !== null && record.incoming.seq <= pushed.seq;
        update(record, {
          base: pushed,
          incoming: isSuperseded ? null : record.incoming,
          inFlight: null,
        });
        yield* PubSub.publish(bus, pushed.recordId);
      }),

      cursor: Effect.sync(() => cursor),
      changes: Stream.fromPubSub(bus),
    });
  }),
);
