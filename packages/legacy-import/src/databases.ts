import { Effect, Schema } from "effect";

/** The browser does not let us see the old app's databases. */
export class OldDataUnavailable extends Schema.TaggedError<OldDataUnavailable>()(
  "OldDataUnavailable",
  { cause: Schema.Defect() },
) {}

/**
 * The only code that touches the old databases. It can list them and read them, and
 * nothing else: they may hold the user's only copy.
 */
export const listDatabases = Effect.tryPromise({
  try: async () => (await indexedDB.databases()).flatMap(({ name }) => name ?? []),
  catch: (cause) => new OldDataUnavailable({ cause }),
});

const open = (name: string) =>
  Effect.callback<IDBDatabase, OldDataUnavailable>((resume) => {
    let isGivenUp = false;
    const fail = (cause: unknown) => resume(Effect.fail(new OldDataUnavailable({ cause })));
    try {
      // Without a version, so the browser never upgrades it.
      const request = indexedDB.open(name);
      // Runs only if the database is gone since it was listed. Aborting leaves none.
      request.onupgradeneeded = () => request.transaction?.abort();
      request.onerror = () => fail(request.error);
      request.onsuccess = () => {
        const db = request.result;
        // The old app may want to upgrade or delete it. Do not stand in its way.
        db.onversionchange = () => db.close();
        if (isGivenUp) db.close();
        else resume(Effect.succeed(db));
      };
    } catch (cause) {
      fail(cause);
    }
    return Effect.sync(() => {
      isGivenUp = true;
    });
  }).pipe(
    // Opening waits as long as another tab holds up an upgrade.
    Effect.timeoutOrElse({
      duration: "10 seconds",
      orElse: () => Effect.fail(new OldDataUnavailable({ cause: new Error(`${name} is blocked`) })),
    }),
  );

const read = (name: string, store: string, ask: (store: IDBObjectStore) => IDBRequest) =>
  Effect.acquireUseRelease(
    open(name),
    (db) =>
      Effect.tryPromise({
        try: () =>
          new Promise<unknown>((resolve, reject) => {
            if (!db.objectStoreNames.contains(store)) return resolve(undefined);
            const request = ask(db.transaction(store, "readonly").objectStore(store));
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          }),
        catch: (cause) => new OldDataUnavailable({ cause }),
      }),
    (db) => Effect.sync(() => db.close()),
  );

/** Every row, or none if there is no such store. */
export const readAll = (name: string, store: string) =>
  Effect.map(
    read(name, store, (from) => from.getAll()),
    (rows): ReadonlyArray<unknown> => (Array.isArray(rows) ? rows : []),
  );

/** One row, or undefined. */
export const readOne = (name: string, store: string, key: string) =>
  read(name, store, (from) => from.get(key));
