import { Context, Effect, Layer } from "effect";
import { BlobStore, RecordId, RecordStore } from "@ichinichi/contracts";
import { envelope } from "@ichinichi/testing";
import { fullName } from "../src/database";
import { KeyStore, layer } from "../src/index";

export const freshName = () => `test-${crypto.randomUUID()}`;

/** A new, empty database for every test. */
export const freshLayer = Layer.unwrap(Effect.sync(() => layer(freshName())));

/** Its own connection, as every browser tab has. Closed at the end of the scope. */
export const openTab = (name: string) =>
  Effect.map(Layer.build(layer(name)), (context) => ({
    records: Context.get(context, RecordStore),
    blobs: Context.get(context, BlobStore),
    keys: Context.get(context, KeyStore),
  }));

export const serverRecord = (id: string, seq = 1) => ({
  recordId: RecordId.make(id),
  seq,
  envelope: envelope(id),
});

export const answer = <A>(request: IDBRequest<A>): Promise<A> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

/** Opens a database without the store, as another app version would. */
export const openRaw = (name: string, version?: number) =>
  Effect.acquireRelease(
    Effect.promise(() => answer(indexedDB.open(fullName(name), version))),
    (db) => Effect.sync(() => db.close()),
  );

/** Puts a value into the database behind the store's back. */
export const putRaw = (name: string, storeName: string, value: unknown, key?: IDBValidKey) =>
  Effect.scoped(
    Effect.flatMap(openRaw(name), (db) =>
      Effect.promise(() =>
        answer(db.transaction(storeName, "readwrite").objectStore(storeName).put(value, key)),
      ),
    ),
  );

export const getRaw = (name: string, storeName: string, key: IDBValidKey) =>
  Effect.scoped(
    Effect.flatMap(openRaw(name), (db) =>
      Effect.promise(() => answer<unknown>(db.transaction(storeName).objectStore(storeName).get(key))),
    ),
  );

export const getAllRaw = (name: string, storeName: string) =>
  Effect.scoped(
    Effect.flatMap(openRaw(name), (db) =>
      Effect.promise(() =>
        answer<unknown[]>(db.transaction(storeName).objectStore(storeName).getAll()),
      ),
    ),
  );
