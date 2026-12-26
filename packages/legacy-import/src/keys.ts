import { Effect, Option, Redacted, Schema } from "effect";
import { Base64 } from "effect/encoding";
import { sha256 } from "./hash";
import { CannotRead } from "./oldJournal";

type Bytes = Uint8Array<ArrayBuffer>;

const base64 = Schema.Uint8ArrayFromBase64;

/** One data key of the old app. Notes and images are sealed with different forms of it. */
export interface OldKey {
  /** SHA-256 of the key, in hex. */
  readonly id: string;
  readonly note: CryptoKey;
  readonly image: CryptoKey;
}
export type OldKeys = ReadonlyMap<string, OldKey>;

/** A key or a piece of data under AES-GCM. */
interface Sealed {
  readonly nonce: Uint8Array;
  readonly ciphertext: Uint8Array;
}

const aes = (raw: Bytes) => crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);

const gcm = (nonce: Uint8Array) => ({ name: "AES-GCM", iv: new Uint8Array(nonce) });

const deriveImageKey = async (raw: Bytes) =>
  crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new Uint8Array(16),
      info: new TextEncoder().encode("dailynotes:image-key:v1"),
    },
    await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveKey"]),
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );

/** Null if it was wrapped with another key, or is damaged. */
const attempt = (unwrap: () => Promise<ArrayBuffer>): Effect.Effect<OldKey | null> =>
  Effect.gen(function* () {
    const raw = new Uint8Array(yield* Effect.tryPromise(unwrap));
    const id = yield* sha256(raw);
    const note = yield* Effect.tryPromise(() => aes(raw));
    return { id, note, image: yield* Effect.tryPromise(() => deriveImageKey(raw)) };
  }).pipe(Effect.orElseSucceed(() => null));

export const unwrapWithKey = (wrapping: CryptoKey, { nonce, ciphertext }: Sealed) =>
  attempt(() => crypto.subtle.decrypt(gcm(nonce), wrapping, new Uint8Array(ciphertext)));

/** The old app's device key may only unwrap, not decrypt. */
export const unwrapWithDeviceKey = (device: CryptoKey, { nonce, ciphertext }: Sealed) =>
  attempt(async () =>
    crypto.subtle.exportKey(
      "raw",
      await crypto.subtle.unwrapKey(
        "raw",
        new Uint8Array(ciphertext),
        device,
        gcm(nonce),
        "AES-GCM",
        true,
        ["decrypt"],
      ),
    ),
  );

export const unwrapWithPassword = (
  password: Redacted.Redacted<string>,
  { salt, iterations }: { readonly salt: Uint8Array; readonly iterations: number },
  { nonce, ciphertext }: Sealed,
) =>
  attempt(async () => {
    const text = new TextEncoder().encode(Redacted.value(password));
    const base = await crypto.subtle.importKey("raw", text, "PBKDF2", false, ["deriveKey"]);
    const wrapping = await crypto.subtle.deriveKey(
      { name: "PBKDF2", hash: "SHA-256", salt: new Uint8Array(salt), iterations },
      base,
      { name: "AES-GCM", length: 256 },
      false,
      ["decrypt"],
    );
    return crypto.subtle.decrypt(gcm(nonce), wrapping, new Uint8Array(ciphertext));
  });

const Iterations = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));

const VaultMeta = Schema.fromJsonString(
  Schema.Struct({
    kdf: Schema.Struct({ salt: base64, iterations: Iterations }),
    wrapped: Schema.Struct({
      password: Schema.Struct({ iv: base64, data: base64 }),
      /** Checked later, because the password works without it. */
      device: Schema.optional(Schema.Unknown),
    }),
  }),
);
const WrappedKey = Schema.Struct({ iv: base64, data: base64 });
/** Entries are checked one by one, so that a damaged one does not spoil the others. */
const Keyring = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));
const asKeyringEntry = Schema.decodeUnknownOption(
  Schema.Struct({ wrappedDek: base64, dekIv: base64 }),
);

/** The old app's settings. Only ever read. */
export const setting = <S extends Schema.ConstraintDecoder<unknown>>(
  name: string,
  schema: S,
): S["Type"] | null =>
  Option.getOrNull(Schema.decodeUnknownOption(schema)(localStorage.getItem(`dailynote_${name}`)));

const sealed = ({ iv, data }: typeof WrappedKey.Type): Sealed => ({ nonce: iv, ciphertext: data });

/** What the database `dailynotes-vault` holds. */
export interface DeviceVault {
  readonly deviceKey: unknown;
  readonly deviceDek: unknown;
}

const asCryptoKey = Schema.decodeUnknownOption(Schema.instanceOf(CryptoKey));
const asWrappedKey = Schema.decodeUnknownOption(WrappedKey);

/**
 * Every data key this device can open. `isLocked` means that the old app's local
 * password would open more.
 */
export const openDeviceKeys = Effect.fnUntraced(function* (
  vault: DeviceVault,
  password: Redacted.Redacted<string> | null,
) {
  const found: Array<OldKey | null> = [];
  const deviceKey = Option.getOrNull(asCryptoKey(vault.deviceKey));
  const deviceDek = Option.getOrNull(asWrappedKey(vault.deviceDek));
  if (deviceKey && deviceDek) found.push(yield* unwrapWithDeviceKey(deviceKey, sealed(deviceDek)));

  const meta = setting("vault_meta_v1", VaultMeta);
  let local: OldKey | null = null;
  const forDevice = Option.getOrNull(asWrappedKey(meta?.wrapped.device));
  if (forDevice && deviceKey) local = yield* unwrapWithDeviceKey(deviceKey, sealed(forDevice));
  if (meta && !local && password) {
    local = yield* unwrapWithPassword(password, meta.kdf, sealed(meta.wrapped.password));
  }
  if (local) {
    found.push(local);
    const cached = setting("cloud_dek_cache_v1", Schema.fromJsonString(WrappedKey));
    if (cached) found.push(yield* unwrapWithKey(local.note, sealed(cached)));
    for (const row of Object.values(setting("keyring_v1", Keyring) ?? {})) {
      const entry = Option.getOrNull(asKeyringEntry(row));
      if (!entry) continue;
      const wrapped = { nonce: entry.dekIv, ciphertext: entry.wrappedDek };
      found.push(yield* unwrapWithKey(local.note, wrapped));
    }
  }
  return { keys: keysOf(found), isLocked: meta !== null && local === null };
});

export const keysOf = (keys: Iterable<OldKey | null>): OldKeys =>
  new Map([...keys].flatMap((key) => (key ? [[key.id, key] as const] : [])));

/**
 * Opens a note or an image. Some rows name no key or a wrong one, so the others are
 * tried too: only the right one can open it.
 */
export const openSealed = Effect.fnUntraced(function* (
  keys: OldKeys,
  kind: "note" | "image",
  keyId: string | null | undefined,
  { nonce, ciphertext }: Sealed,
) {
  const named = keyId ? keys.get(keyId) : undefined;
  for (const key of named ? [named, ...keys.values()] : keys.values()) {
    const opened = yield* Effect.tryPromise(() =>
      crypto.subtle.decrypt(gcm(nonce), key[kind], new Uint8Array(ciphertext)),
    ).pipe(Effect.option);
    if (Option.isSome(opened)) return new Uint8Array(opened.value);
  }
  return yield* new CannotRead({ reason: named ? "Damaged" : "NoKey" });
});

/** As above, for text in Base64. */
export const openText = Effect.fnUntraced(function* (
  keys: OldKeys,
  kind: "note" | "image",
  keyId: string | null | undefined,
  stored: { readonly nonce: string; readonly ciphertext: string },
) {
  const decode = (text: string) =>
    Effect.mapError(
      Effect.fromResult(Base64.decode(text)),
      () => new CannotRead({ reason: "Damaged" }),
    );
  const nonce = yield* decode(stored.nonce);
  const ciphertext = yield* decode(stored.ciphertext);
  return yield* openSealed(keys, kind, keyId, { nonce, ciphertext });
});
