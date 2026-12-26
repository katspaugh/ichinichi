import { Schema } from "effect";
import { KeyId, RecordId } from "./ids";

/** Sealed bytes. Everything outside journal and crypto sees only this. */
export const Envelope = Schema.Struct({
  /** 1 today. A higher number comes from a newer app: keep it and pass it on. */
  v: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  keyId: KeyId,
  nonce: Schema.Uint8Array,
  ciphertext: Schema.Uint8Array,
});
export type Envelope = typeof Envelope.Type;

/** A version of a record that the server has accepted. `seq` starts at 1. */
export const ServerRecord = Schema.Struct({
  recordId: RecordId,
  seq: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  envelope: Envelope,
});
export type ServerRecord = typeof ServerRecord.Type;

const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((byte, index) => byte === b[index]);

/** Identity of a sealed version. Nonces are random, so equal means the same write. */
export function sameEnvelope(a: Envelope | null, b: Envelope | null): boolean {
  if (!a || !b) return a === b;
  return (
    a.v === b.v &&
    a.keyId === b.keyId &&
    sameBytes(a.nonce, b.nonce) &&
    sameBytes(a.ciphertext, b.ciphertext)
  );
}
