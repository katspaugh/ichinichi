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
