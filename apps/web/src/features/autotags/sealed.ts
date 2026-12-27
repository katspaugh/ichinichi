import { JournalCrypto, KeyId, StoreFull } from "@ichinichi/contracts";
import { Effect, Schema, Stream } from "effect";
import { keepSetting, readSetting } from "../../platform/storage";

const Bytes = Schema.Uint8ArrayFromBase64;
const Sealed = Schema.fromJsonString(
  Schema.Struct({ v: Schema.Int, keyId: KeyId, nonce: Bytes, ciphertext: Bytes }),
);

export interface SealedSetting<A> {
  /** Where it is in `localStorage`. */
  readonly key: string;
  /** Null if nothing is stored, or nothing that this app and journal can read. */
  readonly read: Effect.Effect<A | null>;
  readonly write: (value: A) => Effect.Effect<void, StoreFull>;
  /** Emits when another tab has stored a value. */
  readonly changes: Stream.Stream<void>;
}

/**
 * A small value that says something about the notes, such as the name of a habit.
 * It is encrypted for the journal, and so is its place. `RecordStore` is not for
 * this: the journal takes every record in it for a note.
 */
export const sealedSetting = Effect.fnUntraced(function* <A, I>(
  name: string,
  schema: Schema.Codec<A, I>,
): Effect.fn.Return<SealedSetting<A>, never, JournalCrypto> {
  const crypto = yield* JournalCrypto;
  const id = yield* crypto.recordIdFor(`setting:${name}`);
  const key = `ichinichi_sealed_v1:${id}`;
  const Value = Schema.fromJsonString(schema);
  return {
    key,
    read: Effect.gen(function* () {
      const text = readSetting(key);
      if (text === null) return null;
      const sealed = yield* Schema.decodeUnknownEffect(Sealed)(text);
      return yield* Schema.decodeUnknownEffect(Value)(yield* crypto.open(id, sealed));
    }).pipe(Effect.catch(() => Effect.succeed(null))),
    write: (value) =>
      crypto.seal(id, Schema.encodeSync(Value)(value)).pipe(
        Effect.map((sealed) => keepSetting(key, Schema.encodeSync(Sealed)(sealed))),
        Effect.flatMap((isStored) => (isStored ? Effect.void : Effect.fail(new StoreFull()))),
      ),
    changes: Stream.fromEventListener<StorageEvent>(window, "storage").pipe(
      Stream.filter((event) => event.key === key),
      Stream.map(() => undefined),
    ),
  };
});
