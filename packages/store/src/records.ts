import { Effect, Layer, Option, PubSub, Result, Schema, Stream } from "effect";
import {
  Envelope,
  RecordId,
  RecordStore,
  sameEnvelope,
  ServerRecord,
  StaleRecord,
  StoreDamaged,
  StoreUnavailable,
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
const decodeList = decoder(Schema.Array(Schema.Unknown));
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

const loadRaw = (transaction: IDBTransaction, recordId: RecordId) =>
  answer(transaction.objectStore("records").get(recordId));

const load = async (transaction: IDBTransaction, recordId: RecordId) =>
  decodeRow(recordId, await loadRaw(transaction, recordId));

/** Null instead of an error for a damaged value. */
const decodeIfWhole = <A>(decode: () => A): A | null =>
  Result.getOrElse(Result.try(decode), () => null);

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
    Effect.try({
      try: () => new BroadcastChannel(database.name),
      catch: (cause) => new StoreUnavailable({ cause }),
    }),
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

  /** Reads every row for itself, so that a damaged one does not hide the others. */
  const readRows = (
    pick: (records: IDBObjectStore) => Pick<IDBIndex, "getAll" | "getAllKeys">,
    query?: IDBValidKey,
  ) => {
    const source = (transaction: IDBTransaction) => pick(transaction.objectStore("records"));
    const readKeys = async (transaction: IDBTransaction) =>
      decodeList("records", await answer(source(transaction).getAllKeys(query))) ?? [];
    const decodeOne = (key: unknown, row: unknown) => {
      // Healthy keys are strings. Any other has to be named as well.
      const id = String(key);
      return Result.try({
        try: () => decodeRow(id, row) ?? blank(RecordId.make(id)),
        catch: () => new StoreDamaged({ id }),
      });
    };

    const together = database.read(["records"], async (transaction) => {
      const keys = await readKeys(transaction);
      const rows = decodeList("records", await answer(source(transaction).getAll(query))) ?? [];
      return rows.map((row, index) => decodeOne(keys[index], row));
    });
    // The browser itself may fail on a row, and then gives none of them. Each needs a
    // transaction of its own, because that failure ends the transaction.
    const oneByOne = Effect.flatMap(database.read(["records"], readKeys), (keys) =>
      Effect.forEach(keys, (key) =>
        database
          .read(["records"], async (transaction) =>
            decodeOne(key, await answer(transaction.objectStore("records").get(key as IDBValidKey))),
          )
          .pipe(
            Effect.catchTag("StoreUnavailable", () =>
              Effect.succeed(Result.fail(new StoreDamaged({ id: String(key) }))),
            ),
          ),
      ),
    );
    return Effect.catchTag(together, "StoreUnavailable", () => oneByOne);
  };
  type Rows = ReadonlyArray<Result.Result<LocalRecord, StoreDamaged>>;
  const healthy = (rows: Rows) => rows.filter(Result.isSuccess).map((row) => row.success);
  const damagedIds = (rows: Rows) => rows.filter(Result.isFailure).map((row) => row.failure.id);
  const readAll = readRows((records) => records);

  return RecordStore.of({
    get: (recordId) =>
      database.read(["records"], (transaction) => load(transaction, recordId)),
    list: Effect.map(readAll, healthy),
    damaged: Effect.map(readAll, damagedIds),
    listPending: Effect.map(
      readRows((records) => records.index("pending"), 1),
      (rows) => healthy(rows).map((record) => record.recordId),
    ),

    writeLocal: (recordId, local, expected) => changeIfFresh(recordId, expected, () => ({ local })),
    absorbIncoming: (recordId, local, expected) =>
      changeIfFresh(
        recordId,
        expected,
        ({ incoming }) => incoming && { local, base: incoming, incoming: null },
      ),

    // A damaged row makes way here, unlike anywhere else: the server has a healthy
    // version, and refusing it would stop every later page as well.
    receive: Effect.fnUntraced(function* (records, cursor) {
      const setAside = yield* database.change(
        ["records", "damagedRecords", "values"],
        async (transaction) => {
          const updates = new Map<RecordId, LocalRecord>();
          const damaged = new Map<RecordId, unknown>();
          for (const server of records) {
            const { recordId } = server;
            let record = updates.get(recordId);
            if (!record) {
              const raw = await loadRaw(transaction, recordId);
              const whole = decodeIfWhole(() => decodeRow(recordId, raw));
              if (!whole && raw !== undefined) damaged.set(recordId, raw);
              record = whole ?? blank(recordId);
            }
            const update = received(record, server);
            if (update) updates.set(recordId, changed(record, update));
          }
          const writes: Write[] = [...damaged.values()].map(
            (raw) => (transaction) => transaction.objectStore("damagedRecords").add(raw),
          );
          writes.push(...[...updates.values()].map(save));
          if (cursor !== undefined) {
            writes.push((transaction) => transaction.objectStore("values").put(cursor, "cursor"));
          }
          if (updates.size > 0) writes.push(announce([...updates.keys()]));
          return { result: [...damaged.keys()], writes };
        },
      );
      if (setAside.length > 0) {
        yield* Effect.logWarning("Damaged records set aside for the server's version", setAside);
      }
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

    // Not announced: the engine would take it for an edit, and send it again at once.
    abandonPush: (recordId, envelope) =>
      database.change(["records"], async (transaction) => {
        const record = await load(transaction, recordId);
        const isCurrent = record?.inFlight && sameEnvelope(record.inFlight, envelope);
        return {
          result: undefined,
          writes: isCurrent ? [save(changed(record, { inFlight: null }))] : [],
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

    // Without a readable cursor the download starts again, which changes nothing twice.
    cursor: database.read(["values"], async (transaction) => {
      const raw = await answer(transaction.objectStore("values").get("cursor"));
      return decodeIfWhole(() => decodeCursor("cursor", raw));
    }),
    changes: Stream.fromPubSub(bus),
  });
});

export const layer = Layer.effect(RecordStore, make);
