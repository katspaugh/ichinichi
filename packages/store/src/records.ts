import { Effect, Layer, Option, PubSub, Result, Schema, Stream } from "effect";
import {
  Envelope,
  RecordId,
  RecordStore,
  sameEnvelope,
  ServerRecord,
  StaleRecord,
  StoreDamaged,
  type LocalRecord,
} from "@ichinichi/contracts";
import { answer, Database, decoder, type Write } from "./database";

const Row = Schema.Struct({
  recordId: RecordId,
  revision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  local: Schema.NullOr(Envelope),
  base: Schema.NullOr(ServerRecord),
  incoming: Schema.NullOr(ServerRecord),
  inFlight: Schema.NullOr(Envelope),
});
const decodeRow = decoder(Row);
const decodeIds = decoder(Schema.Array(RecordId));
const decodeKeys = decoder(Schema.Array(Schema.String));
const decodeRows = decoder(Schema.Array(Schema.Unknown));
const decodeCursor = decoder(Schema.String);
const decodeMessage = Schema.decodeUnknownOption(Schema.Array(RecordId));

const blank = (recordId: RecordId): LocalRecord => ({
  recordId,
  revision: 0,
  local: null,
  base: null,
  incoming: null,
  inFlight: null,
});

const isPending = (record: LocalRecord) =>
  record.local !== null &&
  record.incoming === null &&
  !sameEnvelope(record.local, record.base?.envelope ?? null);

/** What a server version changes, or null if it is not news. */
function received(record: LocalRecord, server: ServerRecord): Partial<LocalRecord> | null {
  const newest = Math.max(record.base?.seq ?? 0, record.incoming?.seq ?? 0);
  if (server.seq <= newest) return null;
  const isOurs =
    sameEnvelope(server.envelope, record.inFlight) || sameEnvelope(server.envelope, record.local);
  return isOurs
    ? { base: server, incoming: null, inFlight: null }
    : { incoming: server, inFlight: null };
}

function settled(record: LocalRecord, pushed: ServerRecord): Partial<LocalRecord> | null {
  if (pushed.seq <= (record.base?.seq ?? 0)) return null;
  const isSuperseded = record.incoming !== null && record.incoming.seq <= pushed.seq;
  return { base: pushed, incoming: isSuperseded ? null : record.incoming, inFlight: null };
}

const load = async (transaction: IDBTransaction, recordId: RecordId) =>
  decodeRow(recordId, await answer(transaction.objectStore("records").get(recordId)));

const changed = (record: LocalRecord, change: Partial<LocalRecord>): LocalRecord => ({
  ...record,
  ...change,
  revision: record.revision + 1,
});

const save =
  (record: LocalRecord): Write =>
  (transaction) => {
    // `pending` is there only to be found by its index.
    transaction.objectStore("records").put({ ...record, pending: isPending(record) ? 1 : 0 });
  };

const make = Effect.gen(function* () {
  const database = yield* Database;
  const bus = yield* PubSub.unbounded<RecordId>();
  const channel = yield* Effect.acquireRelease(
    Effect.sync(() => new BroadcastChannel(database.name)),
    (channel) => Effect.sync(() => channel.close()),
  );
  channel.onmessage = ({ data }: MessageEvent<unknown>) => {
    for (const recordId of Option.getOrElse(decodeMessage(data), () => [])) {
      PubSub.publishUnsafe(bus, recordId);
    }
  };

  /**
   * Tells every tab, this one included. Part of the transaction, because the page
   * may not live to see it end. A tab that looks at once has to wait for the end.
   */
  const announce =
    (recordIds: ReadonlyArray<RecordId>): Write =>
    () => {
      // Not `channel`: a channel does not hear itself, and may be closed by now.
      const sender = new BroadcastChannel(database.name);
      sender.postMessage(recordIds);
      sender.close();
    };

  const changeIfFresh = (
    recordId: RecordId,
    expectedRevision: number,
    change: (record: LocalRecord) => Partial<LocalRecord> | null,
  ) =>
    database
      .change(["records"], async (transaction) => {
        const record = (await load(transaction, recordId)) ?? blank(recordId);
        const update = record.revision === expectedRevision ? change(record) : null;
        if (!update) return { result: null, writes: [] };
        const next = changed(record, update);
        return { result: next, writes: [save(next), announce([recordId])] };
      })
      .pipe(Effect.flatMap((next) => (next ? Effect.succeed(next) : new StaleRecord())));

  const readAll = database.read(["records"], async (transaction) => {
    const records = transaction.objectStore("records");
    const [keys, rows] = await Promise.all([
      answer(records.getAllKeys()),
      answer(records.getAll()),
    ]);
    const ids = decodeKeys("records", keys) ?? [];
    return (decodeRows("records", rows) ?? []).map((row, index) =>
      Result.try({
        try: () => decodeRow(ids[index], row) ?? blank(RecordId.make(ids[index])),
        catch: () => new StoreDamaged({ id: ids[index] }),
      }),
    );
  });

  return RecordStore.of({
    get: (recordId) =>
      database.read(["records"], (transaction) => load(transaction, recordId)),
    list: Effect.map(readAll, (rows) => rows.filter(Result.isSuccess).map((row) => row.success)),
    damaged: Effect.map(readAll, (rows) =>
      rows.filter(Result.isFailure).map((row) => row.failure.id),
    ),
    listPending: database.read(["records"], async (transaction) => {
      const pending = transaction.objectStore("records").index("pending");
      return decodeIds("records", await answer(pending.getAllKeys(1))) ?? [];
    }),

    writeLocal: (recordId, local, expected) => changeIfFresh(recordId, expected, () => ({ local })),
    absorbIncoming: (recordId, local, expected) =>
      changeIfFresh(
        recordId,
        expected,
        ({ incoming }) => incoming && { local, base: incoming, incoming: null },
      ),

    receive: (records, cursor) =>
      database.change(["records", "values"], async (transaction) => {
        const updates = new Map<RecordId, LocalRecord>();
        for (const server of records) {
          const { recordId } = server;
          const record =
            updates.get(recordId) ?? (await load(transaction, recordId)) ?? blank(recordId);
          const update = received(record, server);
          if (update) updates.set(recordId, changed(record, update));
        }
        const writes = [...updates.values()].map(save);
        if (cursor !== undefined) {
          writes.push((transaction) => transaction.objectStore("values").put(cursor, "cursor"));
        }
        if (updates.size > 0) writes.push(announce([...updates.keys()]));
        return { result: undefined, writes };
      }),

    startPush: (recordId) =>
      database.change(["records"], async (transaction) => {
        const record = await load(transaction, recordId);
        const envelope = record && isPending(record) ? (record.inFlight ?? record.local) : null;
        if (!record || !envelope) return { result: null, writes: [] };
        return {
          result: { recordId, baseSeq: record.base?.seq ?? 0, envelope },
          writes: record.inFlight ? [] : [save(changed(record, { inFlight: envelope }))],
        };
      }),

    settlePush: (pushed) =>
      database.change(["records"], async (transaction) => {
        const record = await load(transaction, pushed.recordId);
        const update = record && settled(record, pushed);
        return {
          result: undefined,
          writes:
            record && update
              ? [save(changed(record, update)), announce([pushed.recordId])]
              : [],
        };
      }),

    cursor: database.read(["values"], async (transaction) =>
      decodeCursor("cursor", await answer(transaction.objectStore("values").get("cursor"))),
    ),
    changes: Stream.fromPubSub(bus),
  });
});

export const layer = Layer.effect(RecordStore, make);
