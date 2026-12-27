import {
  BlobId,
  isBlobId,
  JournalCrypto,
  JournalId,
  KeyId,
  RecordId,
  type Envelope,
} from "@ichinichi/contracts";
import { runTest } from "@ichinichi/testing";
import { Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  createJournalKey,
  KeySlot,
  layer,
  parseRecoveryKey,
  unwrapWithRecoveryKey,
  type JournalKey,
} from "../src/index";
import * as vectors from "./vectors";

const journalId = JournalId.make(vectors.JOURNAL_ID);
const recordId = RecordId.make(vectors.RECORD_ID);
const blobId = BlobId.make(vectors.BLOB_ID);
const base64 = (text: string) => new Uint8Array(Buffer.from(text, "base64"));

const storedNote: Envelope = {
  v: 1,
  keyId: KeyId.make(vectors.KEY_ID),
  nonce: base64(vectors.NOTE_NONCE),
  ciphertext: base64(vectors.NOTE_CIPHERTEXT),
};
const storedBlob: Envelope = {
  v: 1,
  keyId: KeyId.make(vectors.KEY_ID),
  nonce: base64(vectors.BLOB_NONCE),
  ciphertext: base64(vectors.BLOB_CIPHERTEXT),
};

const fixedKey = Effect.gen(function* () {
  const slot = yield* Schema.decodeUnknownEffect(KeySlot)(vectors.RECOVERY_SLOT);
  return yield* unwrapWithRecoveryKey(slot, yield* parseRecoveryKey(vectors.RECOVERY_KEY));
});

const service = (id: JournalId, key: JournalKey) =>
  Effect.provide(JournalCrypto, layer(id, key));

/** The journal that sealed the stored vectors. */
const fixed = Effect.flatMap(fixedKey, (key) => service(journalId, key));
const fresh = Effect.flatMap(createJournalKey, (key) => service(journalId, key));

const tag = <A, E extends { readonly _tag: string }>(effect: Effect.Effect<A, E>) =>
  Effect.match(effect, { onFailure: (error): string => error._tag, onSuccess: () => "opened" });

const flipBit = (bytes: Uint8Array, bit: number) => {
  const copy = new Uint8Array(bytes);
  copy[bit >> 3] ^= 1 << (bit & 7);
  return copy;
};

describe("data already stored", () => {
  it("still opens, under the same ids", () =>
    runTest(
      Effect.gen(function* () {
        const crypto = yield* fixed;
        expect(yield* crypto.recordIdFor("note:26-12-2026")).toBe(recordId);
        expect(yield* crypto.open(recordId, storedNote)).toBe(vectors.NOTE_TEXT);
        expect([...(yield* crypto.openBlob(blobId, storedBlob))]).toEqual([...vectors.BLOB_BYTES]);
        expect((yield* crypto.seal(recordId, "")).keyId).toBe(vectors.KEY_ID);
      }),
    ));
});

describe("seal and open", () => {
  it.each([
    ["empty", ""],
    ["Unicode", "日々 \u{1f98a} e\u0301 \u0000"],
    ["a byte order mark", "\ufeffhello"],
    ["trailing zeros", "a\u0000\u0000"],
    ["long", "x".repeat(300_000)],
  ])("returns the text unchanged: %s", (_name, text) =>
    runTest(
      Effect.gen(function* () {
        const crypto = yield* fresh;
        expect(yield* crypto.open(recordId, yield* crypto.seal(recordId, text))).toBe(text);
      }),
    ),
  );

  it("returns blob bytes unchanged", () =>
    runTest(
      Effect.gen(function* () {
        const crypto = yield* fresh;
        for (const length of [0, 1, 1020, 1021, 70_001]) {
          const bytes = Uint8Array.from({ length }, (_, index) => index % 251);
          const opened = yield* crypto.openBlob(blobId, yield* crypto.sealBlob(blobId, bytes));
          expect(Buffer.from(opened).equals(Buffer.from(bytes)), `${length} bytes`).toBe(true);
        }
      }),
    ));

  it("never seals the same way twice", () =>
    runTest(
      Effect.gen(function* () {
        const crypto = yield* fresh;
        const envelopes = yield* Effect.replicateEffect(crypto.seal(recordId, "same"), 100);
        const nonces = envelopes.map(({ nonce }) => Buffer.from(nonce).toString("hex"));
        expect(new Set(nonces).size).toBe(100);
        expect(nonces.every((nonce) => nonce.length === 24)).toBe(true);
      }),
    ));
});

describe("opening fails as Tampered", () => {
  const note = (change: Partial<Record<keyof Envelope, unknown>>) =>
    ({ ...storedNote, ...change }) as Envelope;

  it.each<[string, Envelope]>([
    ["every nonce byte zero", note({ nonce: new Uint8Array(12) })],
    ["an empty nonce", note({ nonce: new Uint8Array() })],
    ["a short nonce", note({ nonce: storedNote.nonce.slice(1) })],
    ["an empty ciphertext", note({ ciphertext: new Uint8Array() })],
    ["a truncated ciphertext", note({ ciphertext: storedNote.ciphertext.slice(0, -1) })],
    ["a longer ciphertext", note({ ciphertext: Uint8Array.of(...storedNote.ciphertext, 0) })],
    ["a version that never existed", note({ v: 0 })],
  ])("for %s", (_name, envelope) =>
    runTest(
      Effect.gen(function* () {
        expect(yield* tag((yield* fixed).open(recordId, envelope))).toBe("Tampered");
      }),
    ),
  );

  it("for a flipped bit anywhere in the nonce or ciphertext", () =>
    runTest(
      Effect.gen(function* () {
        const crypto = yield* fixed;
        const { nonce, ciphertext } = storedNote;
        for (let bit = 0; bit < nonce.length * 8; bit++) {
          const envelope = { ...storedNote, nonce: flipBit(nonce, bit) };
          expect(yield* tag(crypto.open(recordId, envelope)), `nonce bit ${bit}`).toBe("Tampered");
        }
        for (let bit = 0; bit < ciphertext.length * 8; bit += 61) {
          const envelope = { ...storedNote, ciphertext: flipBit(ciphertext, bit) };
          expect(yield* tag(crypto.open(recordId, envelope)), `bit ${bit}`).toBe("Tampered");
        }
      }),
    ));

  it("for another record, blob or journal", () =>
    runTest(
      Effect.gen(function* () {
        const crypto = yield* fixed;
        const elsewhere = yield* service(JournalId.make("journal-2"), yield* fixedKey);
        const otherRecord = yield* crypto.recordIdFor("note:27-12-2026");
        expect(yield* tag(crypto.open(otherRecord, storedNote))).toBe("Tampered");
        expect(yield* tag(crypto.openBlob(BlobId.make("blob-2"), storedBlob))).toBe("Tampered");
        expect(yield* tag(elsewhere.open(recordId, storedNote))).toBe("Tampered");
        expect(yield* tag(elsewhere.openBlob(blobId, storedBlob))).toBe("Tampered");
      }),
    ));

  it("for a blob passed off as a record, and the reverse", () =>
    runTest(
      Effect.gen(function* () {
        const crypto = yield* fixed;
        const id = "same-id";
        const blob = yield* crypto.sealBlob(BlobId.make(id), Uint8Array.of(1));
        const record = yield* crypto.seal(RecordId.make(id), "text");
        expect(yield* tag(crypto.open(RecordId.make(id), blob))).toBe("Tampered");
        expect(yield* tag(crypto.openBlob(BlobId.make(id), record))).toBe("Tampered");
      }),
    ));

  it("for ids that would run together if they were simply joined", () =>
    runTest(
      Effect.gen(function* () {
        const key = yield* createJournalKey;
        const one = yield* service(JournalId.make('a","b'), key);
        const two = yield* service(JournalId.make("a"), key);
        const envelope = yield* one.seal(RecordId.make("c"), "text");
        expect(yield* tag(two.open(RecordId.make('b","c'), envelope))).toBe("Tampered");
      }),
    ));
});

describe("an envelope from a newer app", () => {
  it("is reported as newer, whichever key sealed it", () =>
    runTest(
      Effect.gen(function* () {
        for (const crypto of [yield* fixed, yield* fresh]) {
          const errors = [
            yield* Effect.flip(crypto.open(recordId, { ...storedNote, v: 2 })),
            yield* Effect.flip(crypto.openBlob(blobId, { ...storedBlob, v: 2 })),
          ];
          for (const error of errors) {
            expect(error).toMatchObject({ _tag: "NewerEnvelope", version: 2 });
          }
        }
      }),
    ));
});

describe("another key", () => {
  it("is reported as unknown, so the record is retried later", () =>
    runTest(
      Effect.gen(function* () {
        const crypto = yield* fresh;
        expect(yield* Effect.flip(crypto.open(recordId, storedNote))).toMatchObject({
          _tag: "UnknownKey",
          keyId: vectors.KEY_ID,
        });
        expect(yield* tag(crypto.openBlob(blobId, storedBlob))).toBe("UnknownKey");
      }),
    ));

  it("gives other record ids for the same names", () =>
    runTest(
      Effect.gen(function* () {
        const id = yield* (yield* fresh).recordIdFor("note:26-12-2026");
        expect(id).not.toBe(recordId);
      }),
    ));
});

describe("padding", () => {
  const sealedLength = (text: string) =>
    Effect.gen(function* () {
      return (yield* (yield* fresh).seal(recordId, text)).ciphertext.length;
    });

  it("gives texts in one bucket the same length", () =>
    runTest(
      Effect.gen(function* () {
        const small = yield* Effect.forEach(["", "a", "日々", "x".repeat(1020)], sealedLength);
        expect(new Set(small)).toEqual(new Set([1024 + 16]));
        const larger = yield* Effect.forEach(["x".repeat(1021), "x".repeat(2044)], sealedLength);
        expect(new Set(larger)).toEqual(new Set([2048 + 16]));
      }),
    ));

  it("hides the exact size of an image at a cost of at most an eighth", () =>
    runTest(
      Effect.gen(function* () {
        const crypto = yield* fresh;
        const length = (size: number) =>
          Effect.map(
            crypto.sealBlob(blobId, new Uint8Array(size)),
            ({ ciphertext }) => ciphertext.length,
          );
        expect(yield* length(1_000_000)).toBe(yield* length(1_000_500));
        for (const size of [0, 1021, 5_000, 123_456, 1_000_000, 3_333_333]) {
          expect(yield* length(size)).toBeLessThanOrEqual(Math.max(1040, size * 1.125 + 32));
        }
      }),
    ));
});

describe("randomId", () => {
  it("does not repeat and is safe in a path or URL", () =>
    runTest(
      Effect.gen(function* () {
        const crypto = yield* fresh;
        const ids = yield* Effect.replicateEffect(crypto.randomId, 1000);
        expect(new Set(ids).size).toBe(1000);
        for (const id of ids) expect(id).toMatch(/^[\w-]{22}$/);
        // Images get one of these, and those of the old app a keyed hash.
        expect([...ids, yield* crypto.recordIdFor("old-image:../x")].every(isBlobId)).toBe(true);
      }),
    ));
});
