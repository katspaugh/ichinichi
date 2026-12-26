import { Context, Effect, Layer, Option, Schema } from "effect";
import {
  StoreBlocked,
  StoreDamaged,
  StoreFull,
  StoreOutdated,
  StoreUnavailable,
  type StoreError,
} from "@ichinichi/contracts";

/** Raise it for every change to what is stored, so older tabs step aside. */
const VERSION = 1;

/** How long an older tab may take to finish a save and make way. */
const PATIENCE_MS = 1_000;

/** Databases of the app this one replaces. They hold the user's only copy. */
const RESERVED = /^(ichinichi|dailynotes?|rxdb-dexie)-/i;

export type StoreName = "records" | "damagedRecords" | "blobs" | "blobsToUpload" | "values";

/** One request that writes, such as a put. */
export type Write = (transaction: IDBTransaction) => void;

export class Database extends Context.Service<
  Database,
  {
    readonly name: string;
    /** `body` may await only `answer`, or IndexedDB ends the transaction early. */
    read<A>(
      stores: ReadonlyArray<StoreName>,
      body: (transaction: IDBTransaction) => Promise<A>,
    ): Effect.Effect<A, StoreError>;
    /**
     * Stores all writes that `plan` returns, or none, and durably once it succeeds.
     * `plan` only reads, under the same rule as `read`. The writes then follow
     * without a pause: Firefox 144 was seen to keep only the first few when a tab
     * was closed while it alternated between reading and writing.
     */
    change<A>(
      stores: ReadonlyArray<StoreName>,
      plan: (transaction: IDBTransaction) => Promise<{ result: A; writes: ReadonlyArray<Write> }>,
    ): Effect.Effect<A, StoreError>;
  }
>()("@ichinichi/store/Database") {}

/** What IndexedDB replies. Decode it before use. */
export const answer = (request: IDBRequest): Promise<unknown> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

/**
 * Checks a stored value. Null if there is none. Throws `StoreDamaged` if it is not
 * what it should be, which ends the surrounding transaction without a change.
 */
export function decoder<S extends Schema.ConstraintDecoder<unknown>>(schema: S) {
  const decode = Schema.decodeUnknownOption(schema);
  return (id: string, value: unknown): S["Type"] | null => {
    if (value === undefined) return null;
    return Option.getOrThrowWith(decode(value), () => new StoreDamaged({ id }));
  };
}

const isNamed = (cause: unknown, name: string) =>
  cause instanceof DOMException && cause.name === name;

function toStoreError(cause: unknown): StoreError {
  if (cause instanceof StoreDamaged) return cause;
  if (isNamed(cause, "QuotaExceededError")) return new StoreFull();
  if (isNamed(cause, "VersionError")) return new StoreOutdated();
  return new StoreUnavailable({ cause });
}

function createStores(db: IDBDatabase): void {
  db.createObjectStore("records", { keyPath: "recordId" }).createIndex("pending", "pending");
  // Only ever added to, so that nothing in it can be lost.
  db.createObjectStore("damagedRecords", { autoIncrement: true });
  db.createObjectStore("blobs");
  // Kept apart from `blobs`, so an upload can be settled without rewriting an image.
  db.createObjectStore("blobsToUpload");
  db.createObjectStore("values");
}

export const openDatabase = (name: string, version = VERSION) =>
  Effect.callback<IDBDatabase, StoreError>((resume) => {
    let givenUp = false;
    try {
      const request = indexedDB.open(name, version);
      request.onupgradeneeded = () => {
        if (givenUp) request.transaction?.abort();
        else createStores(request.result);
      };
      request.onsuccess = () => {
        if (givenUp) request.result.close();
        else resume(Effect.succeed(request.result));
      };
      request.onerror = () => resume(Effect.fail(toStoreError(request.error)));
      request.onblocked = () => {
        setTimeout(() => {
          if (request.readyState === "done") return;
          givenUp = true;
          resume(Effect.fail(new StoreBlocked()));
        }, PATIENCE_MS);
      };
    } catch (cause) {
      resume(Effect.fail(toStoreError(cause)));
    }
    return Effect.sync(() => {
      givenUp = true;
    });
  });

async function run<A>(
  transaction: IDBTransaction,
  body: (transaction: IDBTransaction) => Promise<A>,
): Promise<A> {
  const finished = new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
  // Also rejects when `body` fails first, and then nobody is waiting for it.
  finished.catch(() => {});
  // Never call `transaction.commit()`: when a disk is full, Firefox 144 then commits
  // the writes that fit and reports success for the one that did not.
  try {
    const result = await body(transaction);
    await finished;
    return result;
  } catch (cause) {
    abort(transaction);
    throw transaction.error ?? cause;
  }
}

function abort(transaction: IDBTransaction): void {
  try {
    transaction.abort();
  } catch (cause) {
    // Already over, which is what we want.
    if (!isNamed(cause, "InvalidStateError")) throw cause;
  }
}

export const layer = (name: string) =>
  Layer.effect(
    Database,
    Effect.gen(function* () {
      if (RESERVED.test(name)) {
        return yield* Effect.die(new Error(`"${name}" may be a database of the current app`));
      }
      const db = yield* Effect.acquireRelease(openDatabase(name), (db) =>
        Effect.sync(() => db.close()),
      );
      let isOutdated = false;
      db.onversionchange = (event) => {
        isOutdated = event.newVersion !== null;
        db.close();
      };

      const transact = <A>(
        mode: IDBTransactionMode,
        stores: ReadonlyArray<StoreName>,
        body: (transaction: IDBTransaction) => Promise<A>,
      ) =>
        Effect.tryPromise({
          try: async () => run(db.transaction(stores, mode, { durability: "strict" }), body),
          catch: (cause) =>
            isOutdated && isNamed(cause, "InvalidStateError")
              ? new StoreOutdated()
              : toStoreError(cause),
        });

      return Database.of({
        name,
        read: (stores, body) => transact("readonly", stores, body),
        change: (stores, plan) =>
          transact("readwrite", stores, async (transaction) => {
            const { result, writes } = await plan(transaction);
            for (const write of writes) write(transaction);
            return result;
          }),
      });
    }),
  );
