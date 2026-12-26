import { JournalId, StoreDamaged, StoreOutdated, type StoreError } from "@ichinichi/contracts";
import {
  createDeviceKey,
  createJournalKey,
  KeySlot,
  layer as cryptoLayer,
  unwrapForDevice,
  wrapForDevice,
} from "@ichinichi/crypto";
import { KeyStore, layer as storeLayer, type DeviceKeys } from "@ichinichi/store";
import { Effect, Layer, Schema } from "effect";

/** A new journal, whose key only this device has. */
const createKeys: Effect.Effect<DeviceKeys> = Effect.gen(function* () {
  const deviceKey = yield* createDeviceKey;
  const slot = yield* wrapForDevice(yield* createJournalKey, deviceKey);
  return {
    journalId: JournalId.make(crypto.randomUUID()),
    deviceKey,
    wrappedKey: yield* Schema.decodeUnknownEffect(Schema.Json)(Schema.encodeSync(KeySlot)(slot)),
    receipt: null,
  };
}).pipe(Effect.orDie);

/** The keys of the journal in this store. The first start creates them. */
const loadKeys = Effect.gen(function* () {
  const store = yield* KeyStore;
  // `saveFirst` returns the keys of another tab, if that was first.
  return (yield* store.load) ?? (yield* store.saveFirst(yield* createKeys));
});

const unlocked = Effect.gen(function* () {
  const { journalId, deviceKey, wrappedKey } = yield* loadKeys;
  const damaged = () => new StoreDamaged({ id: "keys" });
  const slot = yield* Schema.decodeUnknownEffect(KeySlot)(wrappedKey).pipe(
    Effect.mapError(damaged),
  );
  const key = yield* unwrapForDevice(slot, deviceKey).pipe(
    Effect.catchTags({
      NewerSlotFormat: () => Effect.fail<StoreError>(new StoreOutdated()),
      WrongSecret: () => Effect.fail<StoreError>(damaged()),
    }),
  );
  return cryptoLayer(journalId, key);
});

/** Notes, images and keys of one journal, and what seals and opens them. */
export const openStorage = (databaseName: string) =>
  Layer.unwrap(unlocked).pipe(Layer.provideMerge(storeLayer(databaseName)));
