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

/** How long to wait before giving up with `StoreBlocked`, in milliseconds. */
const PATIENCE = {
  /** An older tab is open. It may still be finishing a save. */
  whenBlocked: 1_000,
  /**
   * The browser says nothing at all. That happens while an earlier request, even one
   * that was given up, still waits for an older tab. A slow disk needs time as well.
   */
  whenSilent: 10_000,
};

/**
 * The current app has databases of its own, which hold the user's only copy. None
 * starts like this, so no name can ever open one of them.
 */
export const fullName = (name: string) => `sealed-journal/${name}`;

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

export const openDatabase = (name: string, version = VERSION, patience = PATIENCE) =>
  Effect.callback<IDBDatabase, StoreError>((resume) => {
    let givenUp = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const giveUpAfter = (delay: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        givenUp = true;
        resume(Effect.fail(new StoreBlocked()));
      }, delay);
    };
    try {
      const request = indexedDB.open(fullName(name), version);
      giveUpAfter(patience.whenSilent);
      request.onblocked = () => {
        if (!givenUp) giveUpAfter(patience.whenBlocked);
      };
      request.onupgradeneeded = (event) => {
        clearTimeout(timer);
        if (givenUp) request.transaction?.abort();
        // A later version adds its own step here, for databases older than itself.
        else if (event.oldVersion < 1) createStores(request.result);
      };
      request.onsuccess = () => {
        clearTimeout(timer);
        if (givenUp) request.result.close();
        else resume(Effect.succeed(request.result));
      };
      request.onerror = () => {
        clearTimeout(timer);
        resume(Effect.fail(toStoreError(request.error)));
      };
    } catch (cause) {
      resume(Effect.fail(toStoreError(cause)));
    }
    return Effect.sync(() => {
      clearTimeout(timer);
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
        name: fullName(name),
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
