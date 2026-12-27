import { JournalCrypto, RecordStore } from "@ichinichi/contracts";
import { dayFromDate } from "@ichinichi/core";
import { Journal, layer as journalLayer } from "@ichinichi/journal";
import { FakeCrypto, MemoryRecordStore, runTest } from "@ichinichi/testing";
import { Context, Effect, Layer, SubscriptionRef } from "effect";
import { beforeEach, expect, it, vi } from "vitest";
import { LastWords, restoreLastWords } from "../../src/features/editor/lastWords";
import { Notices } from "../../src/features/notices";

const day = dayFromDate(new Date());
const p = (text: string) => `<div>${text}</div>`;
let kept: Map<string, string>;
const items = () => [...kept.keys()];
beforeEach(() => {
  kept = new Map();
  vi.stubGlobal("localStorage", {
    get length() {
      return kept.size;
    },
    key: (index: number) => items()[index] ?? null,
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  });
  return () => vi.unstubAllGlobals();
});

/** The device's storage, which outlives a page. */
const deviceWith = (key: string) =>
  Effect.map(
    Layer.build(Layer.mergeAll(MemoryRecordStore.layer, FakeCrypto.layer(key))),
    (context) => ({
      store: Context.get(context, RecordStore),
      crypto: Context.get(context, JournalCrypto),
    }),
  );
const device = deviceWith("test-key");
/** One run of the app on that storage. */
const page = ({ store, crypto }: Effect.Success<typeof device>) =>
  Effect.map(
    Layer.build(
      LastWords.layer.pipe(
        Layer.provideMerge(Notices.layer),
        Layer.provideMerge(journalLayer),
        Layer.provide(
          Layer.mergeAll(Layer.succeed(RecordStore, store), Layer.succeed(JournalCrypto, crypto)),
        ),
      ),
    ),
    (context) => ({
      journal: Context.get(context, Journal),
      lastWords: Context.get(context, LastWords),
      notices: Context.get(context, Notices),
    }),
  );
/** One run that is over when this ends, so that other pages get its locks. */
const closedPage = <A>(
  disk: Effect.Success<typeof device>,
  use: (services: Effect.Success<ReturnType<typeof page>>) => Effect.Effect<A, unknown>,
) => Effect.scoped(Effect.flatMap(page(disk), use));
/** The journal alone, as for one that is not open in the app. */
const journalOn = ({ store, crypto }: Effect.Success<typeof device>) =>
  Effect.map(
    Layer.build(
      journalLayer.pipe(
        Layer.provide(
          Layer.mergeAll(Layer.succeed(RecordStore, store), Layer.succeed(JournalCrypto, crypto)),
        ),
      ),
    ),
    (context) => Context.get(context, Journal),
  );
const untilRestored = Effect.gen(function* () {
  while (items().length > 0) yield* Effect.sleep(5);
});

it("stores the last words of a closed page with the next start", () =>
  runTest(
    Effect.gen(function* () {
      const disk = yield* device;
      yield* closedPage(disk, ({ lastWords }) =>
        Effect.sync(() => {
          const words = [{ day, blocks: [p("precious")], base: null, sent: null }];
          expect(lastWords.keep(words)).toBe(true);
        }),
      );
      expect(kept.get(items()[0])).not.toContain("precious");
      const { journal } = yield* page(disk);
      yield* untilRestored;
      expect((yield* journal.read(day))?.blocks).toEqual([p("precious")]);
    }),
  ));

it("does not repeat words whose save was finished while the page closed", () =>
  runTest(
    Effect.gen(function* () {
      const disk = yield* device;
      yield* closedPage(disk, ({ journal, lastWords }) =>
        Effect.gen(function* () {
          const base = yield* journal.write(day, { blocks: [p("a")] }, null);
          lastWords.keep([{ day, blocks: [p("abc")], base, sent: [p("ab")] }]);
          yield* journal.write(day, { blocks: [p("ab")] }, base);
        }),
      );
      const next = yield* page(disk);
      yield* untilRestored;
      expect((yield* next.journal.read(day))?.blocks).toEqual([p("abc")]);
    }),
  ));

it("keeps what another tab wrote meanwhile", () =>
  runTest(
    Effect.gen(function* () {
      const disk = yield* device;
      yield* closedPage(disk, ({ journal, lastWords }) =>
        Effect.gen(function* () {
          const base = yield* journal.write(day, { blocks: [p("a"), p("z")] }, null);
          lastWords.keep([{ day, blocks: [p("a, mine"), p("z")], base, sent: null }]);
          yield* journal.write(day, { blocks: [p("a"), p("z, theirs")] }, base);
        }),
      );
      const next = yield* page(disk);
      yield* untilRestored;
      expect((yield* next.journal.read(day))?.blocks).toEqual([p("a, mine"), p("z, theirs")]);
    }),
  ));

it("forgets words that were saved after all", () =>
  runTest(
    Effect.gen(function* () {
      const { lastWords } = yield* page(yield* device);
      lastWords.keep([{ day, blocks: [p("a")], base: null, sent: null }]);
      lastWords.keep([]);
      expect(items()).toEqual([]);
    }),
  ));

it("says so when it cannot read them, and does not delete them", () =>
  runTest(
    Effect.gen(function* () {
      const disk = yield* device;
      yield* closedPage(disk, ({ lastWords }) =>
        Effect.sync(() => lastWords.keep([{ day, blocks: [p("a")], base: null, sent: null }])),
      );
      const [item] = items();
      const text = JSON.parse(kept.get(item) as string);
      kept.set(item, JSON.stringify({ ...text, nonce: text.ciphertext.slice(0, 32) }));
      const { notices } = yield* page(disk);
      while (!(yield* SubscriptionRef.get(notices.state)).problem) yield* Effect.sleep(5);
      expect((yield* SubscriptionRef.get(notices.state)).problem?._tag).toBe("Tampered");
      expect(items()).toEqual([item]);
    }),
  ));

it("can store the words of a journal that is not open any more", () =>
  runTest(
    Effect.gen(function* () {
      holdAllLocks(() => false);
      const disk = yield* device;
      yield* closedPage(disk, ({ lastWords }) =>
        Effect.sync(() =>
          lastWords.keep([{ day, blocks: [p("precious")], base: null, sent: null }]),
        ),
      );
      const journal = yield* journalOn(disk);
      expect(yield* restoreLastWords(journal, disk.crypto)).toEqual([]);
      expect((yield* journal.read(day))?.blocks).toEqual([p("precious")]);
      expect(items()).toEqual([]);
    }),
  ));

/** Another tab has every lock, or these, and keeps it. */
const holdAllLocks = (isHeld = (_: string) => true) =>
  vi.stubGlobal("navigator", {
    locks: {
      request: (name: string, { signal }: LockOptions, run: () => unknown) =>
        isHeld(name)
          ? new Promise((_, reject) =>
              signal?.addEventListener("abort", () => reject(signal.reason as Error)),
            )
          : Promise.resolve().then(run),
    },
  });
const keep = (disk: Effect.Success<typeof device>, text: string) =>
  closedPage(disk, ({ lastWords }) =>
    Effect.sync(() => lastWords.keep([{ day, blocks: [p(text)], base: null, sent: null }])),
  );

it("tells of words it cannot read at once, while it waits for another page", () =>
  runTest(
    Effect.gen(function* () {
      const disk = yield* device;
      yield* keep(disk, "of an open page");
      const [held] = items();
      kept.set(`${held}-damaged`, "?");
      holdAllLocks((name) => name === held);
      const { notices } = yield* page(disk);
      while (!(yield* SubscriptionRef.get(notices.state)).problem) yield* Effect.sleep(5);
      expect(items()).toHaveLength(2);
    }),
  ));

it("keeps the words of two journals apart", () =>
  runTest(
    Effect.gen(function* () {
      holdAllLocks(() => false);
      const [old, current] = [yield* deviceWith("old"), yield* deviceWith("current")];
      yield* keep(old, "old words");
      const open = yield* page(current);
      yield* Effect.sleep(20);
      expect(items()).toHaveLength(1);
      expect((yield* SubscriptionRef.get(open.notices.state)).problem).toBeNull();
      const journal = yield* journalOn(old);
      expect(yield* restoreLastWords(journal, old.crypto)).toEqual([]);
      expect(items()).toEqual([]);
      expect((yield* journal.read(day))?.blocks).toEqual([p("old words")]);
      expect(yield* open.journal.read(day)).toBeNull();
    }),
  ));

it("without locks, leaves the words of other journals, as their page may be open", () =>
  runTest(
    Effect.gen(function* () {
      vi.stubGlobal("navigator", {});
      const disk = yield* device;
      yield* keep(disk, "precious");
      const journal = yield* journalOn(disk);
      expect(yield* restoreLastWords(journal, disk.crypto)).toEqual([]);
      expect(items()).toHaveLength(1);
      // The open journal takes them: nobody else ever would.
      yield* page(disk);
      yield* untilRestored;
      expect((yield* journal.read(day))?.blocks).toEqual([p("precious")]);
    }),
  ));

it("does not wait for ever when the browser refuses a lock", () =>
  runTest(
    Effect.gen(function* () {
      vi.stubGlobal("navigator", {
        locks: { request: () => Promise.reject(new DOMException("no", "SecurityError")) },
      });
      const disk = yield* device;
      yield* keep(disk, "precious");
      const journal = yield* journalOn(disk);
      expect(yield* restoreLastWords(journal, disk.crypto)).toEqual([]);
      expect(items()).toHaveLength(1);
    }),
  ));

it("closes even while it waits for the words of a page that is still open", () =>
  runTest(
    Effect.gen(function* () {
      const disk = yield* device;
      const { lastWords } = yield* page(disk);
      lastWords.keep([{ day, blocks: [p("precious")], base: null, sent: null }]);
      holdAllLocks();
      yield* closedPage(disk, () => Effect.sleep(20));
      expect(items()).toHaveLength(1);
    }),
  ));

it("leaves the words of a page that is still open, and does not wait long for it", () =>
  runTest(
    Effect.gen(function* () {
      const disk = yield* device;
      const { journal, lastWords } = yield* page(disk);
      lastWords.keep([{ day, blocks: [p("precious")], base: null, sent: null }]);
      holdAllLocks();
      expect(yield* restoreLastWords(journal, disk.crypto)).toEqual([]);
      expect(yield* journal.read(day)).toBeNull();
      expect(items()).toHaveLength(1);
    }),
  ));

it("reports words it cannot read, and still stores the others", () =>
  runTest(
    Effect.gen(function* () {
      holdAllLocks(() => false);
      const disk = yield* device;
      yield* closedPage(disk, ({ lastWords }) =>
        Effect.sync(() => lastWords.keep([{ day, blocks: [p("fine")], base: null, sent: null }])),
      );
      const journal = yield* journalOn(disk);
      const damaged = `${items()[0]}-damaged`;
      kept = new Map([[damaged, "?"], ...kept]);
      const problems = yield* restoreLastWords(journal, disk.crypto);
      expect(problems.map(({ _tag }) => _tag)).toEqual(["MalformedNote"]);
      expect((yield* journal.read(day))?.blocks).toEqual([p("fine")]);
      expect(items()).toEqual([damaged]);
    }),
  ));
