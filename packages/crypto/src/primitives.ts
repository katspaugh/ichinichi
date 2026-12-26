import { Effect } from "effect";
import { argon2id as argon2idHash } from "hash-wasm";

/** Bytes that WebCrypto accepts. */
export type Bytes = Uint8Array<ArrayBuffer>;

export const utf8 = (text: string): Bytes => new TextEncoder().encode(text);

export const randomBytes = (length: number): Bytes =>
  crypto.getRandomValues(new Uint8Array(length));

export interface Argon2Cost {
  readonly memoryKiB: number;
  readonly passes: number;
  readonly lanes: number;
}

/** 32 bytes. Fails if WebAssembly is blocked or the device cannot spare the memory. */
export const argon2id = (password: Uint8Array, salt: Uint8Array, cost: Argon2Cost) =>
  Effect.tryPromise(() =>
    argon2idHash({
      password,
      salt,
      memorySize: cost.memoryKiB,
      iterations: cost.passes,
      parallelism: cost.lanes,
      hashLength: 32,
      outputType: "binary",
    }),
  );

export const hkdf = (
  secret: Uint8Array,
  salt: Uint8Array,
  info: Uint8Array,
  length: number,
): Effect.Effect<Bytes> =>
  Effect.promise(async () => {
    const key = await crypto.subtle.importKey("raw", new Uint8Array(secret), "HKDF", false, [
      "deriveBits",
    ]);
    const params = {
      name: "HKDF",
      hash: "SHA-256",
      salt: new Uint8Array(salt),
      info: new Uint8Array(info),
    };
    return new Uint8Array(await crypto.subtle.deriveBits(params, key, length * 8));
  });

/** One secret, many independent keys: each `label` gives an unrelated one. */
export const deriveBytes = (secret: Uint8Array, label: string, length = 32) =>
  hkdf(secret, new Uint8Array(), utf8(`ichinichi/v1/${label}`), length);

export const deriveAesKey = (secret: Uint8Array, label: string): Effect.Effect<CryptoKey> =>
  Effect.flatMap(deriveBytes(secret, label), (bytes) =>
    Effect.promise(() =>
      crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]),
    ),
  );

const NONCE_LENGTH = 12;
const TAG_LENGTH = 16;

/** AES-256-GCM under a random nonce. `context` is authenticated but not included. */
export const encrypt = (key: CryptoKey, plaintext: Bytes, context: Bytes) =>
  Effect.promise(async () => {
    const nonce = randomBytes(NONCE_LENGTH);
    const params = { name: "AES-GCM", iv: nonce, additionalData: context };
    const ciphertext = await crypto.subtle.encrypt(params, key, plaintext);
    return { nonce, ciphertext: new Uint8Array(ciphertext) };
  });

/** Null when the key, the context or any byte differs from what was encrypted. */
export const decrypt = (
  key: CryptoKey,
  nonce: Uint8Array,
  ciphertext: Uint8Array,
  context: Bytes,
): Effect.Effect<Bytes | null> =>
  Effect.promise(async () => {
    if (nonce.length !== NONCE_LENGTH || ciphertext.length < TAG_LENGTH) return null;
    const params = { name: "AES-GCM", iv: new Uint8Array(nonce), additionalData: context };
    try {
      return new Uint8Array(await crypto.subtle.decrypt(params, key, new Uint8Array(ciphertext)));
    } catch (error) {
      // The sizes are right, so this can only be the authentication check. Compared
      // by name: under jsdom, WebCrypto's DOMException is not the global one.
      if (error instanceof Error && error.name === "OperationError") return null;
      throw error;
    }
  });

/** Joins the parts so that different parts never give the same bytes. */
export const contextOf = (...parts: ReadonlyArray<string | number>): Bytes =>
  utf8(JSON.stringify(parts));
