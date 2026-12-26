import { JournalCrypto, KeyId, Tampered, type RecordId } from "@ichinichi/contracts";
import { Day, MalformedNote, Note } from "@ichinichi/core";
import { Journal } from "@ichinichi/journal";
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { randomBytes } from "@noble/ciphers/utils.js";
import { Context, Effect, Layer, Schema } from "effect";
import { Base64 } from "effect/encoding";
import { lock, tryLock } from "../../platform/locks";
import { keepSetting, readSetting, settingsWith, writeSetting } from "../../platform/storage";
import { Notices } from "../notices";
import type { Blocks } from "./entries";

/** The text of a day that is not stored yet. */
export interface Unsaved {
  readonly day: Day;
  readonly blocks: Blocks;
  /** The stored note that the text is based on. */
  readonly base: Note | null;
  /** What a running save is storing. It may or may not get there. */
  readonly sent: Blocks | null;
}

const PREFIX = "ichinichi_unsaved_v1:";
const Blocks = Schema.Array(Schema.String);
const Words = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      day: Day,
      blocks: Blocks,
      base: Schema.NullOr(Note),
      sent: Schema.NullOr(Blocks),
    }),
  ),
);
const Bytes = Schema.Uint8ArrayFromBase64;
const Kept = Schema.fromJsonString(
  Schema.Struct({
    /** The secret of the page that wrote this, sealed for the journal. */
    secret: Schema.Struct({ v: Schema.Int, keyId: KeyId, nonce: Bytes, ciphertext: Bytes }),
    nonce: Bytes,
    ciphertext: Bytes,
  }),
);
const same = (a: Blocks, b: Blocks) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Keeps text that is not stored yet when the page goes away. Storing a note takes
 * a few milliseconds, which a page that is being closed does not get. What it can
 * do is write to `localStorage`, so the text goes there, encrypted, and the next
 * start stores it.
 *
 * `JournalCrypto` cannot encrypt at once either. So every page makes a secret of
 * its own when it starts, has that sealed in good time, and uses it at the end.
 */
export class LastWords extends Context.Service<
  LastWords,
  {
    /**
     * Replaces what this page has kept, at once. Returns whether it worked.
     * An empty list forgets everything.
     */
    readonly keep: (unsaved: ReadonlyArray<Unsaved>) => boolean;
  }
>()("@ichinichi/web/LastWords") {
  static readonly layer = Layer.effect(
    LastWords,
    Effect.gen(function* () {
      const journal = yield* Journal;
      const crypto = yield* JournalCrypto;
      const notices = yield* Notices;
      const recordId = yield* crypto.recordIdFor(NAME);
      const own = prefixOf(recordId) + (yield* crypto.randomId);
      const key = randomBytes(32);
      const secret = yield* crypto.seal(recordId, Base64.encode(key));

      // Held as long as this page lives, so that no other tab takes its words.
      yield* Effect.acquireRelease(lock(own), (release) => Effect.sync(release)).pipe(
        Effect.forkScoped({ startImmediately: true }),
      );
      // They stay on the device if it fails: after an update they may be readable.
      yield* restoreAll(journal, crypto, lock).pipe(
        Effect.flatMap((problems) =>
          Effect.forEach(problems, (error) => notices.send({ _tag: "Problem", error })),
        ),
        Effect.forkScoped,
      );

      return LastWords.of({
        keep: (unsaved) => {
          if (unsaved.length === 0) {
            writeSetting(own, null);
            return true;
          }
          const nonce = randomBytes(24);
          const text = new TextEncoder().encode(Schema.encodeSync(Words)(unsaved));
          const ciphertext = xchacha20poly1305(key, nonce, bind(own)).encrypt(text);
          return keepSetting(own, Schema.encodeSync(Kept)({ secret, nonce, ciphertext }));
        },
      });
    }),
  );
}

/** Ties the text to its place, so that it cannot be passed off as another. */
const bind = (item: string) => new TextEncoder().encode(item);

const open = Effect.fnUntraced(function* (
  crypto: Crypto,
  recordId: RecordId,
  item: string,
  text: string,
) {
  const malformed = Effect.mapError(() => new MalformedNote());
  const kept = yield* Schema.decodeUnknownEffect(Kept)(text).pipe(malformed);
  const key = yield* crypto.open(recordId, kept.secret);
  const words = yield* Effect.try({
    try: () => {
      const bytes = xchacha20poly1305(
        Uint8Array.from(atob(key), (character) => character.charCodeAt(0)),
        kept.nonce,
        bind(item),
      ).decrypt(kept.ciphertext);
      return new TextDecoder().decode(bytes);
    },
    catch: () => new Tampered(),
  });
  return yield* Schema.decodeUnknownEffect(Words)(words).pipe(malformed);
});

type Crypto = JournalCrypto["Service"];
type TakeLock = (name: string) => Effect.Effect<(() => void) | null>;

const NAME = "last-words";
/** The id differs between journals, and their words must not mix. */
const prefixOf = (recordId: RecordId) => `${PREFIX}${recordId}:`;

const restore = Effect.fnUntraced(function* (
  journal: Journal["Service"],
  { day, blocks, base, sent }: Unsaved,
) {
  const current = yield* journal.read(day);
  // The save that was running got there, so the text continues from it.
  const isStored = current !== null && sent !== null && same(current.blocks, sent);
  yield* journal.write(day, { blocks }, isStored ? current : base);
});

/** Stores what closed pages have left for a journal. Returns what went wrong. */
const restoreAll = Effect.fnUntraced(function* (
  journal: Journal["Service"],
  crypto: Crypto,
  takeLock: TakeLock,
) {
  const recordId = yield* crypto.recordIdFor(NAME);
  const restoreItem = Effect.fnUntraced(function* (item: string) {
    const text = readSetting(item);
    // Another tab was faster.
    if (text === null) return;
    const words = yield* open(crypto, recordId, item, text);
    yield* Effect.forEach(words, (unsaved) => restore(journal, unsaved), { discard: true });
    writeSetting(item, null);
  });
  const problems = yield* Effect.forEach(
    settingsWith(prefixOf(recordId)),
    (item) =>
      Effect.acquireUseRelease(
        takeLock(item),
        (release) => (release ? restoreItem(item) : Effect.void),
        (release) => Effect.sync(() => release?.()),
      ).pipe(
        Effect.as([]),
        Effect.catch((error) => Effect.succeed([error])),
      ),
    { concurrency: "unbounded" },
  );
  return problems.flat();
});

/**
 * Stores what closed pages have left for a journal that is not the open one, and
 * returns what went wrong. What could not be stored stays on the device, and so
 * do the words of a page that is still open. It does not wait for that page.
 */
export const restoreLastWords = (journal: Journal["Service"], crypto: Crypto) =>
  restoreAll(journal, crypto, tryLock);
