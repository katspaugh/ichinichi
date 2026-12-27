import { JournalCrypto, KeyId, StoreDamaged, StoreFull, type OpenError } from "@ichinichi/contracts";
import { Effect, Schema, Stream } from "effect";
import { keepSetting, readSetting } from "../../platform/storage";

const Bytes = Schema.Uint8ArrayFromBase64;
const Sealed = Schema.fromJsonString(
  Schema.Struct({ v: Schema.Int, keyId: KeyId, nonce: Bytes, ciphertext: Bytes }),
);

export interface SealedSetting<A> {
  /** Where it is in `localStorage`. */
  readonly key: string;
  /** Null if nothing is stored. What cannot be read is kept as it is. */
  readonly read: Effect.Effect<A | null, OpenError | StoreDamaged>;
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
  const damaged = Effect.mapError(() => new StoreDamaged({ id }));
  const Value = Schema.fromJsonString(schema);
  return {
    key,
    read: Effect.gen(function* () {
      const text = readSetting(key);
      if (text === null) return null;
      const sealed = yield* Schema.decodeUnknownEffect(Sealed)(text).pipe(damaged);
      return yield* Schema.decodeUnknownEffect(Value)(yield* crypto.open(id, sealed)).pipe(damaged);
    }),
    write: (value) =>
      crypto.seal(id, Schema.encodeSync(Value)(value)).pipe(
        Effect.map((sealed) => keepSetting(key, Schema.encodeSync(Sealed)(sealed))),
        Effect.flatMap((isStored) => (isStored ? Effect.void : Effect.fail(new StoreFull()))),
      ),
    changes: Stream.suspend(() => Stream.fromEventListener<StorageEvent>(window, "storage")).pipe(
      Stream.filter((event) => event.key === key),
      Stream.map(() => undefined),
    ),
  };
});
