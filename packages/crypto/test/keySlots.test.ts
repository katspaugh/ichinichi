import { runTest } from "@ichinichi/testing";
import { Effect, Redacted, Schema } from "effect";
import { beforeAll, describe, expect, it } from "vitest";
import {
  createDeviceKey,
  createJournalKey,
  createRecoveryKey,
  deriveFromPassword,
  KeySlot,
  parseRecoveryKey,
  unwrapForDevice,
  unwrapWithPassword,
  unwrapWithRecoveryKey,
  wrapForDevice,
  wrapWithPassword,
  wrapWithRecoveryKey,
  type JournalKey,
} from "../src/index";
import { runSlow, SLOW } from "./slow";
import {
  DEVICE_KEY_BYTES,
  DEVICE_SLOT,
  EMAIL,
  PASSWORD,
  PASSWORD_SLOT,
  RECOVERY_KEY,
  RECOVERY_SLOT,
  SHORT_KEY_SLOT,
} from "./vectors";

const decodeSlot = Schema.decodeUnknownEffect(KeySlot);
const encodeSlot = Schema.encodeEffect(KeySlot);
const bytes = (key: JournalKey) => [...Redacted.value(key)];
const FIXED_KEY = Array.from({ length: 32 }, (_, index) => index);

const importAes = (raw: Uint8Array<ArrayBuffer>) =>
  Effect.promise(() =>
    crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]),
  );
const tag = <A, E extends { readonly _tag: string }>(effect: Effect.Effect<A, E>) =>
  Effect.match(effect, { onFailure: (error): string => error._tag, onSuccess: () => "opened" });

let password: Effect.Success<ReturnType<typeof deriveFromPassword>>;
beforeAll(async () => {
  password = await runSlow(deriveFromPassword(EMAIL, Redacted.make(PASSWORD)));
}, SLOW);

describe("slots already stored still open", () => {
  it("with the password", () =>
    runTest(
      Effect.gen(function* () {
        const slot = yield* decodeSlot(PASSWORD_SLOT);
        expect(bytes(yield* unwrapWithPassword(slot, password.wrappingKey))).toEqual(FIXED_KEY);
      }),
    ));

  it("with the recovery key", () =>
    runTest(
      Effect.gen(function* () {
        const slot = yield* decodeSlot(RECOVERY_SLOT);
        const recovery = yield* parseRecoveryKey(RECOVERY_KEY);
        expect(bytes(yield* unwrapWithRecoveryKey(slot, recovery))).toEqual(FIXED_KEY);
      }),
    ));

  it("on the device", () =>
    runTest(
      Effect.gen(function* () {
        const slot = yield* decodeSlot(DEVICE_SLOT);
        const deviceKey = yield* importAes(DEVICE_KEY_BYTES);
        expect(bytes(yield* unwrapForDevice(slot, deviceKey))).toEqual(FIXED_KEY);
      }),
    ));
});

describe("a new journal key", () => {
  it("comes back from each slot, also after a trip through JSON", () =>
    runTest(
      Effect.gen(function* () {
        const key = yield* createJournalKey;
        const recovery = yield* createRecoveryKey;
        const deviceKey = yield* createDeviceKey;
        const stored = (slot: KeySlot) =>
          Effect.flatMap(encodeSlot(slot), (encoded) =>
            decodeSlot(JSON.parse(JSON.stringify(encoded))),
          );
        const viaPassword = yield* stored(yield* wrapWithPassword(key, password.wrappingKey));
        const viaRecovery = yield* stored(yield* wrapWithRecoveryKey(key, recovery));
        const viaDevice = yield* stored(yield* wrapForDevice(key, deviceKey));

        expect(bytes(yield* unwrapWithPassword(viaPassword, password.wrappingKey))).toEqual(bytes(key));
        expect(bytes(yield* unwrapWithRecoveryKey(viaRecovery, recovery))).toEqual(bytes(key));
        expect(bytes(yield* unwrapForDevice(viaDevice, deviceKey))).toEqual(bytes(key));
      }),
    ));

  it("is 256 random bits and prints as redacted, like the recovery key", () =>
    runTest(
      Effect.gen(function* () {
        const [key, other] = [yield* createJournalKey, yield* createJournalKey];
        expect(bytes(key)).toHaveLength(32);
        expect(bytes(key)).not.toEqual(bytes(other));
        const recovery = yield* createRecoveryKey;
        expect(`${key} ${recovery}`).toBe("<redacted:JournalKey> <redacted:RecoveryKey>");
        expect(JSON.stringify({ key, recovery })).not.toContain(Redacted.value(recovery));
      }),
    ));

  it("wraps differently every time", () =>
    runTest(
      Effect.gen(function* () {
        const key = yield* createJournalKey;
        const deviceKey = yield* createDeviceKey;
        const wrap = Effect.flatMap(wrapForDevice(key, deviceKey), encodeSlot);
        expect(yield* wrap).not.toEqual(yield* wrap);
      }),
    ));

  it("is wrapped by a device key that cannot be read out", () =>
    runTest(Effect.map(createDeviceKey, (key) => expect(key.extractable).toBe(false))));
});

describe("a slot stays closed", () => {
  it("for another password, recovery key or device", () =>
    runTest(
      Effect.gen(function* () {
        const other = yield* createDeviceKey;
        const recovery = yield* createRecoveryKey;
        expect(yield* tag(unwrapWithPassword(yield* decodeSlot(PASSWORD_SLOT), other))).toBe("WrongSecret");
        expect(yield* tag(unwrapWithRecoveryKey(yield* decodeSlot(RECOVERY_SLOT), recovery))).toBe("WrongSecret");
        expect(yield* tag(unwrapForDevice(yield* decodeSlot(DEVICE_SLOT), other))).toBe("WrongSecret");
      }),
    ));

  it("for the login secret, which the server knows", () =>
    runTest(
      Effect.gen(function* () {
        const secret = Buffer.from(Redacted.value(password.loginSecret), "base64url");
        const slot = yield* decodeSlot(PASSWORD_SLOT);
        const known = yield* importAes(new Uint8Array(secret));
        expect(yield* tag(unwrapWithPassword(slot, known))).toBe("WrongSecret");
      }),
    ));

  it("when it is relabelled or altered", () =>
    runTest(
      Effect.gen(function* () {
        const deviceKey = yield* importAes(DEVICE_KEY_BYTES);
        const relabelled = yield* decodeSlot({ ...DEVICE_SLOT, kind: "password" });
        expect(yield* tag(unwrapWithPassword(relabelled, deviceKey))).toBe("WrongSecret");
        expect(yield* tag(unwrapForDevice(relabelled, deviceKey))).toBe("WrongSecret");
        for (const change of [
          { nonce: PASSWORD_SLOT.nonce },
          { nonce: "" },
          { nonce: "AwM=" },
          { wrappedKey: PASSWORD_SLOT.wrappedKey },
          { wrappedKey: "" },
        ]) {
          const slot = yield* decodeSlot({ ...DEVICE_SLOT, ...change });
          expect(yield* tag(unwrapForDevice(slot, deviceKey)), JSON.stringify(change)).toBe("WrongSecret");
        }
      }),
    ));
});

it("does not accept a key of the wrong length", () =>
  runTest(
    Effect.gen(function* () {
      const deviceKey = yield* importAes(DEVICE_KEY_BYTES);
      const slot = yield* decodeSlot(SHORT_KEY_SLOT);
      expect(yield* tag(unwrapForDevice(slot, deviceKey))).toBe("WrongSecret");
    }),
  ));

describe("a slot written by a newer app", () => {
  const newer = { v: 2, kind: "passkey", sealed: { by: "something else" } };

  it("is reported as newer, whatever its fields are", () =>
    runTest(
      Effect.gen(function* () {
        const slot = yield* decodeSlot(newer);
        const recovery = yield* createRecoveryKey;
        const results = [
          yield* tag(unwrapWithPassword(slot, password.wrappingKey)),
          yield* tag(unwrapWithRecoveryKey(slot, recovery)),
          yield* tag(unwrapForDevice(slot, password.wrappingKey)),
          yield* tag(unwrapForDevice(yield* decodeSlot({ ...DEVICE_SLOT, v: 2 }), password.wrappingKey)),
        ];
        expect(results).toEqual(Array(4).fill("NewerSlotFormat"));
      }),
    ));

  it("keeps the fields this version does not know when stored again", () =>
    runTest(
      Effect.gen(function* () {
        expect(yield* encodeSlot(yield* decodeSlot(newer))).toEqual(newer);
      }),
    ));

  it.each([
    ["no version", { ...DEVICE_SLOT, v: undefined }],
    ["version 0", { ...DEVICE_SLOT, v: 0 }],
    ["version 1 without a key", { v: 1, kind: "device", nonce: DEVICE_SLOT.nonce }],
    ["version 1 of an unknown kind", { ...DEVICE_SLOT, kind: "passkey" }],
  ])("is not confused with a damaged one: %s", (_name, damaged) =>
    runTest(Effect.map(tag(decodeSlot(damaged)), (result) => expect(result).toBe("SchemaError"))),
  );
});
