import type { Bytes } from "./primitives";

const HEADER = 4;
const SMALLEST = 1024;

/** Powers of two. A note reveals only roughly how long it is. */
export const textBucket = (size: number) => 2 ** Math.ceil(Math.log2(size));

/**
 * Padmé (Nikitin et al., 2019). Images are too large to double, so this rounds
 * up by at most 12%, still leaving many sizes that look the same.
 */
export const blobBucket = (size: number) => {
  const exponent = Math.floor(Math.log2(size));
  const unit = 2 ** (exponent - Math.floor(Math.log2(exponent)) - 1);
  return Math.ceil(size / unit) * unit;
};

/** The length, the content, then zeros up to the bucket size. */
export function pad(content: Uint8Array, bucket: (size: number) => number): Bytes {
  const padded = new Uint8Array(bucket(Math.max(SMALLEST, HEADER + content.length)));
  new DataView(padded.buffer).setUint32(0, content.length);
  padded.set(content, HEADER);
  return padded;
}

/** Null if this was not made by `pad`. */
export function unpad(padded: Bytes): Bytes | null {
  if (padded.length < HEADER) return null;
  const length = new DataView(padded.buffer).getUint32(0);
  return length <= padded.length - HEADER ? padded.slice(HEADER, HEADER + length) : null;
}
