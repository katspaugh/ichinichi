import {
  JournalCrypto,
  KeyId,
  NewerEnvelope,
  RecordId,
  Tampered,
  UnknownKey,
  type Envelope,
  type JournalId,
} from "@ichinichi/contracts";
import { Effect, Layer, Redacted } from "effect";
import { Base64Url } from "effect/encoding";
import type { JournalKey } from "./keys";
import { blobBucket, pad, textBucket, unpad } from "./padding";
import {
  contextOf,
  decrypt,
  deriveAesKey,
  deriveBytes,
  encrypt,
  randomBytes,
  utf8,
  type Bytes,
} from "./primitives";

const make = Effect.fnUntraced(function* (journalId: JournalId, journalKey: JournalKey) {
  const secret = Redacted.value(journalKey);
  // Derived, so the same key has the same id on every device.
  const keyId = KeyId.make(Base64Url.encode(yield* deriveBytes(secret, "key-id", 16)));
  const noteKey = yield* deriveAesKey(secret, "note-key");
  const blobKey = yield* deriveAesKey(secret, "blob-key");
  const idBytes = yield* deriveBytes(secret, "id-key");
  const idKey = yield* Effect.promise(() =>
    crypto.subtle.importKey("raw", idBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]),
  );

  const contextFor = (kind: "record" | "blob", id: string, v: number) =>
    contextOf("ichinichi/envelope", v, kind, journalId, id, keyId);

  const seal = (key: CryptoKey, padded: Bytes, context: Bytes): Effect.Effect<Envelope> =>
    Effect.map(encrypt(key, padded, context), (sealed) => ({ v: 1, keyId, ...sealed }));

  const open = Effect.fnUntraced(function* (key: CryptoKey, envelope: Envelope, context: Bytes) {
    if (envelope.v > 1) return yield* new NewerEnvelope({ version: envelope.v });
    if (envelope.keyId !== keyId) return yield* new UnknownKey({ keyId: envelope.keyId });
    const padded = yield* decrypt(key, envelope.nonce, envelope.ciphertext, context);
    const content = padded && unpad(padded);
    return content ?? (yield* new Tampered());
  });

  return JournalCrypto.of({
    recordIdFor: (name) =>
      Effect.map(
        Effect.promise(() => crypto.subtle.sign("HMAC", idKey, utf8(name))),
        (mac) => RecordId.make(Base64Url.encode(new Uint8Array(mac))),
      ),
    seal: (id, text) => seal(noteKey, pad(utf8(text), textBucket), contextFor("record", id, 1)),
    open: (id, envelope) =>
      Effect.map(open(noteKey, envelope, contextFor("record", id, envelope.v)), (bytes) =>
        // Without `ignoreBOM` the decoder would drop a leading U+FEFF.
        new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes),
      ),
    sealBlob: (id, bytes) => seal(blobKey, pad(bytes, blobBucket), contextFor("blob", id, 1)),
    openBlob: (id, envelope) => open(blobKey, envelope, contextFor("blob", id, envelope.v)),
    randomId: Effect.sync(() => Base64Url.encode(randomBytes(16))),
  });
});

/** Seals and opens content for one journal with its unlocked key. */
export const layer = (journalId: JournalId, key: JournalKey): Layer.Layer<JournalCrypto> =>
  Layer.effect(JournalCrypto, make(journalId, key));
