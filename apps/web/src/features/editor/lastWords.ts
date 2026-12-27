import { JournalCrypto, KeyId, Tampered, type RecordId } from "@ichinichi/contracts";
import { Day, MalformedNote, Note } from "@ichinichi/core";
import { Journal } from "@ichinichi/journal";
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { randomBytes } from "@noble/ciphers/utils.js";
import { Context, Effect, Layer, Schema } from "effect";
import { Base64 } from "effect/encoding";
import { holdLock } from "../../platform/locks";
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
      yield* holdLock(own).pipe(Effect.forkScoped({ startImmediately: true }));
      // They stay on the device if it fails: after an update they may be readable.
      yield* restoreAll(journal, crypto, {
        // Without locks they are taken from a page that may be open. It loses nothing:
        // they are stored, and it stores its own text later. Nobody else would do it.
        canTake: (lock) => lock !== "held",
        onProblem: (error) => notices.send({ _tag: "Problem", error }),
      }).pipe(Effect.forkScoped);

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

const restoreItem = Effect.fnUntraced(function* (
  journal: Journal["Service"],
  crypto: Crypto,
  recordId: RecordId,
  item: string,
) {
  const text = readSetting(item);
  // Another tab was faster.
  if (text === null) return;
  const words = yield* open(crypto, recordId, item, text);
  yield* Effect.forEach(words, (unsaved) => restore(journal, unsaved), { discard: true });
  writeSetting(item, null);
});

type Problem = Effect.Error<ReturnType<typeof restoreItem>>;
type Lock = Effect.Success<ReturnType<typeof holdLock>>;

/** Stores what closed pages have left for a journal. */
const restoreAll = Effect.fnUntraced(function* (
  journal: Journal["Service"],
  crypto: Crypto,
  options: {
    /** How long to wait for a page that is still open, in milliseconds. */
    readonly patience?: number;
    readonly canTake: (lock: Lock) => boolean;
    /** Called at once, as other words may have to wait for their page. */
    readonly onProblem: (error: Problem) => Effect.Effect<void>;
  },
) {
  const recordId = yield* crypto.recordIdFor(NAME);
  yield* Effect.forEach(
    settingsWith(prefixOf(recordId)),
    (item) =>
      holdLock(item, options.patience).pipe(
        Effect.flatMap((lock) =>
          options.canTake(lock) ? restoreItem(journal, crypto, recordId, item) : Effect.void,
        ),
        Effect.scoped,
        Effect.catch(options.onProblem),
      ),
    { concurrency: "unbounded", discard: true },
  );
});

/**
 * Stores what closed pages have left for a journal that is not the open one, and
 * returns what went wrong. What could not be stored stays on the device, and so
 * do the words of a page that is still open. It waits half a second for that page,
 * because a page that has just closed may still be letting go of them. A browser
 * without locks cannot tell, so there all words stay.
 */
export const restoreLastWords = Effect.fnUntraced(function* (
  journal: Journal["Service"],
  crypto: Crypto,
) {
  const problems: Problem[] = [];
  yield* restoreAll(journal, crypto, {
    patience: 500,
    canTake: (lock) => lock === "mine",
    onProblem: (error) => Effect.sync(() => void problems.push(error)),
  });
  return problems;
});
