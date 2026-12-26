import { Effect, Option, Schema } from "effect";
import { Envelope, KeyId, Rejected, ServerRecord } from "@ichinichi/contracts";

/** Decodes an answer. One that makes no sense is refused, never guessed at. */
export const decode = <S extends Schema.Codec<unknown, unknown>>(schema: S) => {
  const parse = Schema.decodeUnknownEffect(schema);
  return (input: unknown): Effect.Effect<S["Type"], Rejected> =>
    Effect.mapError(
      parse(input),
      () => new Rejected({ message: "The server's answer could not be understood" }),
    );
};

const fromBase64 = Schema.decodeUnknownOption(Schema.Uint8ArrayFromBase64);

/**
 * Text that is no base64 becomes bytes that nobody can open. So its record shows up
 * as one that cannot be merged, instead of making every pull of its page fail.
 */
const toBytes = (text: string) =>
  Option.getOrElse(fromBase64(text), () => new TextEncoder().encode(text));

/** A record as a row or a push reply carries it. Bytes are base64. */
const Row = Schema.Struct({
  record_id: ServerRecord.fields.recordId,
  seq: ServerRecord.fields.seq,
  v: Envelope.fields.v,
  key_id: KeyId,
  nonce: Schema.String,
  ciphertext: Schema.String,
});
export const ROW_COLUMNS = "record_id,seq,v,key_id,nonce,ciphertext";

export const toRecord = ({ record_id, seq, v, key_id, nonce, ciphertext }: typeof Row.Type): ServerRecord => ({
  recordId: record_id,
  seq,
  envelope: { v, keyId: key_id, nonce: toBytes(nonce), ciphertext: toBytes(ciphertext) },
});

export const PulledRows = Schema.Array(
  Schema.Struct({ ...Row.fields, change: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)) }),
);

export const PushReply = Schema.Union([
  Schema.Struct({ accepted: Schema.Literal(true) }),
  Schema.Struct({ accepted: Schema.Literal(false), current: Schema.NullOr(Row) }),
]);

const toBase64 = Schema.encodeSync(Schema.Uint8ArrayFromBase64);

export const envelopeArguments = ({ v, keyId, nonce, ciphertext }: Envelope) => ({
  p_v: v,
  p_key_id: keyId,
  p_nonce: toBase64(nonce),
  p_ciphertext: toBase64(ciphertext),
});

const decodeEnvelope = decode(Envelope);

const VERSION_BYTES = 8;

/** A blob file: version, key id length, key id, nonce length, nonce, ciphertext. */
export function packEnvelope({ v, keyId, nonce, ciphertext }: Envelope): Uint8Array<ArrayBuffer> {
  const key = new TextEncoder().encode(keyId);
  if (key.length > 255 || nonce.length > 255) throw new Error("Key id or nonce is too long");
  const parts = [new Uint8Array(VERSION_BYTES), [key.length], key, [nonce.length], nonce, ciphertext];
  const file = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  new DataView(file.buffer).setBigUint64(0, BigInt(v));
  let at = VERSION_BYTES;
  for (const part of parts.slice(1)) {
    file.set(part, at);
    at += part.length;
  }
  return file;
}

/** A file cut short gives empty or missing parts. Those that decode fail to open later. */
export function unpackEnvelope(file: Uint8Array): Effect.Effect<Envelope, Rejected> {
  const keyAt = VERSION_BYTES + 1;
  const nonceAt = keyAt + (file[keyAt - 1] ?? 0) + 1;
  const ciphertextAt = nonceAt + (file[nonceAt - 1] ?? 0);
  return decodeEnvelope({
    v:
      file.length < VERSION_BYTES
        ? null
        : Number(new DataView(file.buffer, file.byteOffset).getBigUint64(0)),
    keyId: new TextDecoder().decode(file.subarray(keyAt, nonceAt - 1)),
    nonce: file.slice(nonceAt, ciphertextAt),
    ciphertext: file.slice(ciphertextAt),
  });
}
