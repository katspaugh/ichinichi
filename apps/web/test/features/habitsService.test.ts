// @vitest-environment jsdom
import { JournalCrypto, JournalId } from "@ichinichi/contracts";
import { createJournalKey, layer as cryptoLayer } from "@ichinichi/crypto";
import { runTest } from "@ichinichi/testing";
import { Context, Effect, Layer, SubscriptionRef } from "effect";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { HabitsState } from "../../src/features/habits/machine";
import { Habits } from "../../src/features/habits/service";

const OLD = "dailynote_pinned_habits_v1";
const kept = () => JSON.stringify({ ...localStorage });

const start = (crypto: Layer.Layer<JournalCrypto>) =>
  Effect.gen(function* () {
    const habits = Context.get(yield* Layer.build(Layer.provide(Habits.layer, crypto)), Habits);
    /** Waits for a state. */
    const until = Effect.fnUntraced(function* (isThere: (state: HabitsState) => boolean) {
      let state = yield* SubscriptionRef.get(habits.state);
      while (!isThere(state)) {
        yield* Effect.sleep(5);
        state = yield* SubscriptionRef.get(habits.state);
      }
      return state;
    });
    const pinned = (...names: string[]) =>
      until((state) => state._tag === "Ready" && state.pinned.join() === names.join());
    return { habits, pinned, until };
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

// The current app still uses it, and no data of the user may be deleted.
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

afterEach(() => vi.restoreAllMocks());

const failures = [
  {
    tag: "StoreFull",
    breakIt: () =>
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new DOMException("full", "QuotaExceededError");
      }),
  },
  {
    tag: "Crashed",
    breakIt: () => vi.spyOn(crypto.subtle, "encrypt").mockRejectedValue(new TypeError("bug")),
  },
];
it.each(failures)("keeps a change for now and says so after $tag", ({ tag, breakIt }) =>
  runTest(
    Effect.gen(function* () {
      const { habits, pinned, until } = yield* start(yield* journal);
      yield* pinned();
      breakIt();
      yield* habits.send({ _tag: "Toggled", type: "run" });
      const state = yield* until((now) => now._tag === "Ready" && now.error !== null);
      expect(state).toMatchObject({ pinned: ["run"], error: { _tag: tag } });
      vi.restoreAllMocks();
      yield* habits.send({ _tag: "Retry" });
      yield* until((now) => now._tag === "Ready" && now.error === null);
    }),
  ),
);

it("does not fall back to the old list when the new one cannot be read", () =>
  runTest(
    Effect.gen(function* () {
      localStorage.setItem(OLD, JSON.stringify(["run"]));
      const crypto = yield* journal;
      const first = yield* start(crypto);
      yield* first.pinned("run");
      const before = kept();
      yield* first.habits.send({ _tag: "Toggled", type: "run" });
      yield* stored(before);
      const key = Object.keys(localStorage).find((name) => name !== OLD) ?? "";
      localStorage.setItem(key, "damaged");
      const second = yield* start(crypto);
      const state = yield* second.until((now) => now._tag === "Failed");
      expect(state.pinned).toEqual([]);
      expect(localStorage.getItem(key)).toBe("damaged");
    }),
  ));
