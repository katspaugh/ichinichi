// @vitest-environment jsdom
import { JournalCrypto, JournalId } from "@ichinichi/contracts";
import { createJournalKey, layer as cryptoLayer } from "@ichinichi/crypto";
import { layer as journalLayer } from "@ichinichi/journal";
import { MemoryRecordStore, runTest } from "@ichinichi/testing";
import { Context, Effect, Layer, SubscriptionRef } from "effect";
import { beforeEach, expect, it, vi } from "vitest";
import { Habits } from "../../src/features/habits/service";
import { Notices } from "../../src/features/notices";

const OLD = "dailynote_pinned_habits_v1";
const kept = () => JSON.stringify({ ...localStorage });

const start = (crypto: Layer.Layer<JournalCrypto>) =>
  Effect.gen(function* () {
    const context = yield* Layer.build(
      Habits.layer.pipe(
        Layer.provideMerge(Notices.layer),
        Layer.provide(journalLayer),
        Layer.provide(Layer.merge(crypto, MemoryRecordStore.layer)),
      ),
    );
    const habits = Context.get(context, Habits);
    const pinned = Effect.fnUntraced(function* (...names: string[]) {
      const isThere = ({ _tag, pinned }: Effect.Success<ReturnType<typeof now>>) =>
        _tag === "Ready" && JSON.stringify(pinned) === JSON.stringify(names);
      while (!isThere(yield* now())) yield* Effect.sleep(5);
    });
    const now = () => SubscriptionRef.get(habits.state);
    return { habits, notices: Context.get(context, Notices), pinned };
  });

const journal = Effect.map(createJournalKey, (key) => cryptoLayer(JournalId.make("j"), key));
/** Waits until something else is stored. */
const stored = Effect.fnUntraced(function* (before: string) {
  while (kept() === before) yield* Effect.sleep(5);
});

beforeEach(() => localStorage.clear());

it("remembers pinned habits after a restart, unreadable on the device", () =>
  runTest(
    Effect.gen(function* () {
      const crypto = yield* journal;
      const first = yield* start(crypto);
      yield* first.pinned();
      const before = kept();
      yield* first.habits.send({ _tag: "Toggled", type: "meditation" });
      yield* first.pinned("meditation");
      yield* stored(before);
      expect(kept()).not.toContain("meditation");
      yield* (yield* start(crypto)).pinned("meditation");
    }),
  ));

it("takes over the list of the current app once, and leaves it as it is", () =>
  runTest(
    Effect.gen(function* () {
      const old = JSON.stringify(["run", "Run", "book-notes"]);
      localStorage.setItem(OLD, old);
      const crypto = yield* journal;
      const first = yield* start(crypto);
      yield* first.pinned("run", "book-notes");
      const before = kept();
      yield* first.habits.send({ _tag: "Toggled", type: "run" });
      yield* first.habits.send({ _tag: "Toggled", type: "book-notes" });
      yield* first.pinned();
      yield* stored(before);
      yield* Effect.sleep(20);
      expect(localStorage.getItem(OLD)).toBe(old);
      yield* (yield* start(crypto)).pinned();
    }),
  ));

it("starts empty when the old list makes no sense", () => {
  localStorage.setItem(OLD, '{"run":true}');
  return runTest(
    Effect.gen(function* () {
      yield* (yield* start(yield* journal)).pinned();
    }),
  );
});

it("hears of a change in another tab", () =>
  runTest(
    Effect.gen(function* () {
      const crypto = yield* journal;
      const [here, there] = [yield* start(crypto), yield* start(crypto)];
      yield* here.pinned();
      yield* there.pinned();
      const before = kept();
      yield* there.habits.send({ _tag: "Toggled", type: "run" });
      yield* stored(before);
      // Browsers send this only to other tabs.
      window.dispatchEvent(new StorageEvent("storage", { key: localStorage.key(0) }));
      yield* here.pinned("run");
    }),
  ));

it("keeps a change for now and says so when it cannot be stored", () =>
  runTest(
    Effect.gen(function* () {
      const { habits, notices, pinned } = yield* start(yield* journal);
      yield* pinned();
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new DOMException("full", "QuotaExceededError");
      });
      yield* habits.send({ _tag: "Toggled", type: "run" });
      while ((yield* SubscriptionRef.get(notices.state)).problem === null) yield* Effect.sleep(5);
      yield* pinned("run");
      expect((yield* SubscriptionRef.get(notices.state)).problem?._tag).toBe("StoreFull");
    }),
  ).finally(() => vi.restoreAllMocks()));
