import { Context, Effect, Layer, Schema } from "effect";
import { JournalId, type StoreError } from "@ichinichi/contracts";
import { answer, Database, decoder, type Write } from "./database";

const DeviceKeys = Schema.Struct({
  journalId: JournalId,
  /** Cannot be exported, so copied files do not reveal it. Opens `wrappedKey`. */
  deviceKey: Schema.instanceOf(CryptoKey).check(
    Schema.makeFilter((key) => !key.extractable, { expected: "a non-extractable key" }),
  ),
  /** The journal key as an encoded key slot. Only the crypto package can read it. */
  wrappedKey: Schema.Json,
  /** Sealed proof that the recovery key was confirmed. Null until it is. */
  receipt: Schema.NullOr(Schema.Json),
});
export type DeviceKeys = typeof DeviceKeys.Type;

const decodeKeys = decoder(DeviceKeys);
const isDeviceKeys = Schema.is(DeviceKeys);

/** What this device needs to open its journal without a password. */
export class KeyStore extends Context.Service<
  KeyStore,
  {
    /** Null on a device that has no journal yet. */
    readonly load: Effect.Effect<DeviceKeys | null, StoreError>;
    /**
     * Stores the keys of a new journal unless there are some already, because
     * replacing them would make every stored note unreadable. Returns the keys that
     * are stored now. Use those: another tab may have been first.
     */
    saveFirst(keys: DeviceKeys): Effect.Effect<DeviceKeys, StoreError>;
    /** Replaces the receipt, or removes it with null. The keys must exist. */
    saveReceipt(receipt: Schema.Json): Effect.Effect<void, StoreError>;
  }
>()("@ichinichi/store/KeyStore") {}

const read = async (transaction: IDBTransaction) =>
  decodeKeys("keys", await answer(transaction.objectStore("values").get("keys")));

const save =
  (keys: DeviceKeys): Write =>
  (transaction) =>
    transaction.objectStore("values").put(keys, "keys");

export const layer = Layer.effect(
  KeyStore,
  Effect.map(Database, (database) =>
    KeyStore.of({
      load: database.read(["values"], read),
      saveFirst: (given) =>
        Effect.suspend(() => {
          // A copy, so that what is checked is also what is stored.
          const keys = { ...given };
          if (!isDeviceKeys(keys)) {
            return Effect.die(new Error("Not device keys, or the device key can be exported"));
          }
          return database.change(["values"], async (transaction) => {
            const stored = await read(transaction);
            return { result: stored ?? keys, writes: stored ? [] : [save(keys)] };
          });
        }),
      saveReceipt: (receipt) =>
        database
          .change(["values"], async (transaction) => {
            const stored = await read(transaction);
            return { result: stored !== null, writes: stored ? [save({ ...stored, receipt })] : [] };
          })
          .pipe(
            Effect.flatMap((isSaved) =>
              isSaved ? Effect.void : Effect.die(new Error("A receipt needs a journal")),
            ),
          ),
    }),
  ),
);
