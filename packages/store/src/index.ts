import { Layer } from "effect";
import * as Blobs from "./blobs";
import * as Database from "./database";
import * as Keys from "./keys";
import * as Records from "./records";

export { KeyStore, type DeviceKeys } from "./keys";

/**
 * Everything this device stores for one journal, in one IndexedDB database. Provide
 * it once per tab: `changes` reports what this and other tabs write.
 */
export const layer = (databaseName: string) =>
  Layer.mergeAll(Records.layer, Blobs.layer, Keys.layer).pipe(
    Layer.provide(Database.layer(databaseName)),
  );
