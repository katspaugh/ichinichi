import { Effect, Redacted, Schema } from "effect";
import {
  JOURNAL_KEY_BYTES,
  recoverySecret,
  toJournalKey,
  type JournalKey,
  type RecoveryKey,
} from "./keys";
import { contextOf, decrypt, deriveAesKey, encrypt } from "./primitives";

const Kind = Schema.Literals(["password", "recovery", "device"]);
type Kind = typeof Kind.Type;

/** Version 1 also fixes how the wrapping key is derived, Argon2id cost included. */
const SlotV1 = Schema.Struct({
  v: Schema.Literal(1),
  kind: Kind,
  nonce: Schema.Uint8ArrayFromBase64,
  wrappedKey: Schema.Uint8ArrayFromBase64,
});

/** Its fields are unknown here. They are kept, so storing it again loses nothing. */
const NewerSlot = Schema.StructWithRest(
  Schema.Struct({ v: Schema.Int.check(Schema.isGreaterThan(1)) }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);

/**
 * The journal key, wrapped by one secret. Its encoded form is plain JSON and safe
 * to store on the server.
 */
export const KeySlot = Schema.Union([SlotV1, NewerSlot]);
export type KeySlot = typeof KeySlot.Type;

/** Another password, recovery key or device, or the slot was altered. */
export class WrongSecret extends Schema.TaggedError<WrongSecret>()("WrongSecret", {}) {}

/** Written by a newer version of the app. Update to open it. */
export class NewerSlotFormat extends Schema.TaggedError<NewerSlotFormat>()("NewerSlotFormat", {
  version: Schema.Int,
}) {}

const isV1 = Schema.is(SlotV1);
const contextFor = (kind: Kind) => contextOf("ichinichi/key-slot", 1, kind);

const wrap = (kind: Kind, key: JournalKey, wrappingKey: CryptoKey): Effect.Effect<KeySlot> =>
  Effect.map(
    encrypt(wrappingKey, new Uint8Array(Redacted.value(key)), contextFor(kind)),
    ({ nonce, ciphertext }) => ({ v: 1, kind, nonce, wrappedKey: ciphertext }),
  );

const unwrap = Effect.fnUntraced(function* (kind: Kind, slot: KeySlot, wrappingKey: CryptoKey) {
  if (!isV1(slot)) return yield* new NewerSlotFormat({ version: slot.v });
  if (slot.kind !== kind) return yield* new WrongSecret();
  const key = yield* decrypt(wrappingKey, slot.nonce, slot.wrappedKey, contextFor(kind));
  if (key?.length !== JOURNAL_KEY_BYTES) return yield* new WrongSecret();
  return toJournalKey(key);
});

const recoveryWrappingKey = (recovery: RecoveryKey) =>
  deriveAesKey(recoverySecret(recovery), "recovery-wrapping-key");

export const wrapWithPassword = (key: JournalKey, wrappingKey: CryptoKey) =>
  wrap("password", key, wrappingKey);

export const wrapWithRecoveryKey = (key: JournalKey, recovery: RecoveryKey) =>
  Effect.flatMap(recoveryWrappingKey(recovery), (secret) => wrap("recovery", key, secret));

/** `deviceKey` comes from `createDeviceKey`. */
export const wrapForDevice = (key: JournalKey, deviceKey: CryptoKey) =>
  wrap("device", key, deviceKey);

export const unwrapWithPassword = (slot: KeySlot, wrappingKey: CryptoKey) =>
  unwrap("password", slot, wrappingKey);

export const unwrapWithRecoveryKey = (slot: KeySlot, recovery: RecoveryKey) =>
  Effect.flatMap(recoveryWrappingKey(recovery), (secret) => unwrap("recovery", slot, secret));

export const unwrapForDevice = (slot: KeySlot, deviceKey: CryptoKey) =>
  unwrap("device", slot, deviceKey);
