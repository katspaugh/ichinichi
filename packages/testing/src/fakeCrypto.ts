import { Effect, Layer } from "effect";
import {
  JournalCrypto,
  KeyId,
  NewerEnvelope,
  RecordId,
  Tampered,
  UnknownKey,
  type Envelope,
  type OpenError,
} from "@ichinichi/contracts";

let ids = 0;

/** Like real ids, these are safe in a path. The names stay readable, and different. */
const toId = (name: string) =>
  name.replace(/[^A-Za-z0-9-]/g, (character) => `_${character.charCodeAt(0).toString(16)}_`);

/**
 * NOT ENCRYPTION. Keeps text readable in failures while still enforcing the
 * contract: wrong key, wrong record and altered headers all fail to open.
 */
export const layer = (key = "test-key") =>
  Layer.sync(JournalCrypto, () => {
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();

    const sealBytes = (id: string, bytes: Uint8Array): Envelope => ({
      v: 1,
      keyId: KeyId.make(key),
      nonce: encoder.encode(String(++ids)),
      ciphertext: Uint8Array.from([...encoder.encode(`${key}|${id}|`), ...bytes]),
    });
    const openBytes = (
      id: string,
      { v, keyId, ciphertext }: Envelope,
    ): Effect.Effect<Uint8Array, OpenError> => {
      if (v !== 1) return Effect.fail(new NewerEnvelope({ version: v }));
      if (keyId !== key) return Effect.fail(new UnknownKey({ keyId }));
      const header = encoder.encode(`${key}|${id}|`);
      return header.every((byte, index) => ciphertext[index] === byte)
        ? Effect.succeed(ciphertext.slice(header.length))
        : Effect.fail(new Tampered());
    };

    return JournalCrypto.of({
      recordIdFor: (name) => Effect.succeed(RecordId.make(toId(`${key}/${name}`))),
      seal: (id, text) => Effect.sync(() => sealBytes(id, encoder.encode(text))),
      open: (id, envelope) =>
        Effect.map(openBytes(id, envelope), (bytes) => decoder.decode(bytes)),
      sealBlob: (id, bytes) => Effect.sync(() => sealBytes(id, bytes)),
      openBlob: openBytes,
      randomId: Effect.sync(() => `id-${++ids}`),
    });
  });
