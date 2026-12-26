import { Effect, Schema } from "effect";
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

/** A record as a row or a push reply carries it. Bytes are base64. */
const Row = Schema.Struct({
  record_id: ServerRecord.fields.recordId,
  seq: ServerRecord.fields.seq,
  v: Envelope.fields.v,
  key_id: KeyId,
  nonce: Schema.Uint8ArrayFromBase64,
  ciphertext: Schema.Uint8ArrayFromBase64,
});
export const ROW_COLUMNS = "record_id,seq,v,key_id,nonce,ciphertext";

export const toRecord = ({ record_id, seq, v, key_id, nonce, ciphertext }: typeof Row.Type): ServerRecord => ({
  recordId: record_id,
  seq,
  envelope: { v, keyId: key_id, nonce, ciphertext },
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

/** A blob file: version, key id length, key id, nonce length, nonce, ciphertext. */
export function packEnvelope({ v, keyId, nonce, ciphertext }: Envelope): Uint8Array<ArrayBuffer> {
  const key = new TextEncoder().encode(keyId);
  if (key.length > 255 || nonce.length > 255) throw new Error("Key id or nonce is too long");
  const file = new Uint8Array(3 + key.length + nonce.length + ciphertext.length);
  file.set([v, key.length]);
  file.set(key, 2);
  file.set([nonce.length], 2 + key.length);
  file.set(nonce, 3 + key.length);
  file.set(ciphertext, 3 + key.length + nonce.length);
  return file;
}

/** A file cut short gives empty or missing parts. Those that decode fail to open later. */
export function unpackEnvelope(file: Uint8Array): Effect.Effect<Envelope, Rejected> {
  const nonceAt = 3 + (file[1] ?? 0);
  const ciphertextAt = nonceAt + (file[nonceAt - 1] ?? 0);
  return decodeEnvelope({
    v: file[0],
    keyId: new TextDecoder().decode(file.subarray(2, nonceAt - 1)),
    nonce: file.slice(nonceAt, ciphertextAt),
    ciphertext: file.slice(ciphertextAt),
  });
}
