import {
  RecordId,
  RecordStore,
  sameEnvelope,
  StaleRecord,
  StoreFull,
  StoreUnavailable,
  type LocalRecord,
  type ServerRecord,
  type StoreError,
} from "@ichinichi/contracts";
import { Effect, Layer, PubSub, Stream } from "effect";

type Records = ReadonlyMap<RecordId, LocalRecord>;
type Change<A> = (records: Records) => { readonly put: LocalRecord[]; readonly result: A };

const blank = (recordId: RecordId): LocalRecord => ({
  recordId,
  revision: 0,
  local: null,
  base: null,
  incoming: null,
  inFlight: null,
});
const isPending = ({ local, incoming, base }: LocalRecord) =>
  local !== null && incoming === null && !sameEnvelope(local, base?.envelope ?? null);
const next = (record: LocalRecord, change: Partial<LocalRecord>): LocalRecord => ({
  ...record,
  ...change,
  revision: record.revision + 1,
});
const failure = (cause: unknown): StoreError =>
  cause instanceof DOMException && cause.name === "QuotaExceededError"
    ? new StoreFull()
    : new StoreUnavailable({ cause });

function received(record: LocalRecord, server: ServerRecord): LocalRecord | null {
  if (server.seq <= Math.max(record.base?.seq ?? 0, record.incoming?.seq ?? 0)) return null;
  const isOurs =
    sameEnvelope(server.envelope, record.inFlight) || sameEnvelope(server.envelope, record.local);
  return next(record, {
    ...(isOurs ? { base: server, incoming: null } : { incoming: server }),
    inFlight: null,
  });
}

/** Trouble that the browser tests can cause. */
export const trouble = {
  /** Nobody hears of changes, like a tab that the browser has frozen. */
  isDeaf: false,
  /** Nothing can be stored. */
  isFull: false,
};

/**
 * Stands in for `@ichinichi/store` until it is merged, so that the dev server and
 * the browser tests survive a reload and see other tabs. Never part of a build.
 */
export const layer = (name: string) =>
  Layer.effect(
    RecordStore,
    Effect.gen(function* () {
      const bus = yield* PubSub.unbounded<RecordId>();
      const tabs = yield* Effect.acquireRelease(
        Effect.sync(() => new BroadcastChannel(name)),
        (channel) => Effect.sync(() => channel.close()),
      );
      tabs.onmessage = ({ data }) => void PubSub.publishUnsafe(bus, RecordId.make(String(data)));

      const database = yield* Effect.acquireRelease(
        Effect.callback<IDBDatabase, StoreError>((resume) => {
          let request: IDBOpenDBRequest;
          try {
            request = indexedDB.open(name, 1);
          } catch (cause) {
            return resume(Effect.fail(failure(cause)));
          }
          request.onupgradeneeded = () => {
            request.result.createObjectStore("records", { keyPath: "recordId" });
            request.result.createObjectStore("meta");
          };
          request.onsuccess = () => resume(Effect.succeed(request.result));
          request.onerror = () => resume(Effect.fail(failure(request.error)));
        }),
        (open) => Effect.sync(() => open.close()),
      );

      /** Reads everything, changes it and writes it back in one transaction. */
      const step = <A>(change: Change<A>, cursor?: string): Effect.Effect<A, StoreError> =>
        Effect.callback<{ put: LocalRecord[]; result: A }, StoreError>((resume) => {
          const transaction = database.transaction(["records", "meta"], "readwrite");
          const records = transaction.objectStore("records");
          const all = records.getAll();
          let outcome: { put: LocalRecord[]; result: A };
          all.onsuccess = () => {
            const rows = all.result as LocalRecord[];
            outcome = change(new Map(rows.map((record) => [record.recordId, record])));
            if (trouble.isFull && outcome.put.length > 0) {
              resume(Effect.fail(new StoreFull()));
              return transaction.abort();
            }
            for (const record of outcome.put) records.put(record);
            if (cursor !== undefined) transaction.objectStore("meta").put(cursor, "cursor");
          };
          transaction.oncomplete = () => resume(Effect.succeed(outcome));
          transaction.onabort = () => resume(Effect.fail(failure(transaction.error)));
        }).pipe(
          Effect.tap(({ put }) =>
            Effect.sync(() => {
              if (trouble.isDeaf) return;
              for (const { recordId } of put) {
                PubSub.publishUnsafe(bus, recordId);
                tabs.postMessage(recordId);
              }
            }),
          ),
          Effect.map(({ result }) => result),
        );
      const look = <A>(result: (records: Records) => A) =>
        step((records) => ({ put: [], result: result(records) }));

      const changeIfFresh = (
        recordId: RecordId,
        revision: number,
        change: (record: LocalRecord) => Partial<LocalRecord> | null,
      ) =>
        step<LocalRecord | null>((records) => {
          const record = records.get(recordId) ?? blank(recordId);
          const changed = record.revision === revision ? change(record) : null;
          const result = changed && next(record, changed);
          return { put: result ? [result] : [], result };
        }).pipe(
          Effect.flatMap((record) =>
            record ? Effect.succeed(record) : Effect.fail(new StaleRecord()),
          ),
        );

      return RecordStore.of({
        get: (recordId) => look((records) => records.get(recordId) ?? null),
        list: look((records) => [...records.values()]),
        listPending: look((records) =>
          [...records.values()].filter(isPending).map((record) => record.recordId),
        ),
        writeLocal: (recordId, local, revision) =>
          changeIfFresh(recordId, revision, () => ({ local })),
        absorbIncoming: (recordId, local, revision) =>
          changeIfFresh(
            recordId,
            revision,
            ({ incoming }) => incoming && { local, base: incoming, incoming: null },
          ),
        receive: (incoming, cursor) =>
          step((records) => {
            const latest = new Map<RecordId, LocalRecord>();
            for (const server of incoming) {
              const { recordId } = server;
              const record = latest.get(recordId) ?? records.get(recordId) ?? blank(recordId);
              const changed = received(record, server);
              if (changed) latest.set(recordId, changed);
            }
            return { put: [...latest.values()], result: undefined };
          }, cursor),
        startPush: (recordId) =>
          step((records) => {
            const record = records.get(recordId);
            const envelope = record && isPending(record) ? (record.inFlight ?? record.local) : null;
            if (!record || !envelope) return { put: [], result: null };
            const job = { recordId, baseSeq: record.base?.seq ?? 0, envelope };
            return { put: record.inFlight ? [] : [next(record, { inFlight: envelope })], result: job };
          }),
        settlePush: (pushed) =>
          step((records) => {
            const record = records.get(pushed.recordId);
            if (!record || pushed.seq <= (record.base?.seq ?? 0)) {
              return { put: [], result: undefined };
            }
            const isSuperseded = record.incoming !== null && record.incoming.seq <= pushed.seq;
            const incoming = isSuperseded ? null : record.incoming;
            return {
              put: [next(record, { base: pushed, incoming, inFlight: null })],
              result: undefined,
            };
          }),
        cursor: Effect.callback((resume) => {
          const request = database.transaction("meta").objectStore("meta").get("cursor");
          request.onsuccess = () => resume(Effect.succeed((request.result as string) ?? null));
          request.onerror = () => resume(Effect.fail(failure(request.error)));
        }),
        changes: Stream.fromPubSub(bus),
      });
    }),
  );
