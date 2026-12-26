// @vitest-environment jsdom
import { RecordStore, StoreFull } from "@ichinichi/contracts";
import { dayFromDate, parseDay, type Day } from "@ichinichi/core";
import { Journal, layer as journalLayer } from "@ichinichi/journal";
import { FakeCrypto, MemoryRecordStore, runTest } from "@ichinichi/testing";
import { Context, Effect, Layer, SubscriptionRef } from "effect";
import { beforeEach, expect, it } from "vitest";
import { Navigation } from "../../src/features/navigation";
import { Search } from "../../src/features/search";
import { Today } from "../../src/platform/today";

const day = (text: string) => parseDay(text) as Day;
const [first, second] = [day("01-01-2020"), day("02-01-2020")];
const div = (text: string) => `<div>${text}</div>`;

const app = Effect.fnUntraced(function* (store: Layer.Layer<RecordStore> = MemoryRecordStore.layer) {
  const context = yield* Layer.build(
    Search.layer.pipe(
      Layer.provideMerge(Navigation.layer),
      Layer.provideMerge(Today.layer),
      Layer.provideMerge(journalLayer),
      Layer.provide(Layer.mergeAll(store, FakeCrypto.layer())),
    ),
  );
  const search = Context.get(context, Search);
  /** Waits until the results are these days. */
  const results = Effect.fnUntraced(function* (...days: Day[]) {
    const isThere = ({ panel }: typeof search.state extends SubscriptionRef.SubscriptionRef<infer S> ? S : never) =>
      JSON.stringify(panel?.results.map((result) => result.day)) === JSON.stringify(days);
    while (!isThere(yield* SubscriptionRef.get(search.state))) yield* Effect.sleep(5);
  });
  return {
    journal: Context.get(context, Journal),
    navigation: Context.get(context, Navigation),
    search,
    results,
  };
});

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, "", "/?year=2020");
});

it("finds stored notes, and follows every change without a reload", () =>
  runTest(
    Effect.gen(function* () {
      const { journal, search, results } = yield* app();
      yield* journal.write(first, { blocks: [div("a walk in the park")] }, null);
      yield* search.send({ _tag: "Opened", tag: null });
      yield* search.send({ _tag: "Typed", query: "park" });
      yield* results(first);
      const added = yield* journal.write(second, { blocks: [div("the park again")] }, null);
      yield* results(second, first);
      yield* journal.write(second, { blocks: [div("at home")] }, added);
      yield* results(first);
      yield* journal.write(first, { blocks: [] }, yield* journal.read(first));
      yield* results();
    }),
  ));

it("filters by the section types of notes", () =>
  runTest(
    Effect.gen(function* () {
      const { journal, search, results } = yield* app();
      const section = '<div data-section-type="run">+run</div>';
      yield* journal.write(first, { blocks: [section, div("five km")] }, null);
      yield* journal.write(second, { blocks: [div("did not run")] }, null);
      yield* search.send({ _tag: "Opened", tag: "run" });
      yield* results(first);
    }),
  ));

it("opens the chosen day", () =>
  runTest(
    Effect.gen(function* () {
      const { journal, navigation, search, results } = yield* app();
      yield* journal.write(first, { blocks: [div("park")] }, null);
      yield* search.send({ _tag: "Opened", tag: null });
      yield* search.send({ _tag: "Typed", query: "park" });
      yield* results(first);
      yield* search.send({ _tag: "Chosen" });
      while ((yield* SubscriptionRef.get(navigation.state))._tag !== "Day") yield* Effect.sleep(5);
      expect(yield* SubscriptionRef.get(navigation.state)).toMatchObject({ day: first });
    }),
  ));

it("leaves no trace of what was typed or found", () =>
  runTest(
    Effect.gen(function* () {
      const { journal, search, results } = yield* app();
      yield* journal.write(first, { blocks: [div("a secret garden")] }, null);
      yield* search.send({ _tag: "Opened", tag: null });
      yield* search.send({ _tag: "Typed", query: "secret" });
      yield* results(first);
      expect(JSON.stringify({ ...localStorage })).not.toMatch(/secret|garden/);
      expect(window.location.href).not.toMatch(/secret/);
    }),
  ));

it("says when notes cannot be read, and tries again on request", () => {
  let isBroken = true;
  const broken = Layer.effect(
    RecordStore,
    Effect.map(RecordStore, (store) => ({
      ...store,
      list: Effect.suspend(() => (isBroken ? Effect.fail(new StoreFull()) : store.list)),
    })),
  ).pipe(Layer.provide(MemoryRecordStore.layer));
  return runTest(
    Effect.gen(function* () {
      const { journal, search, results } = yield* app(broken);
      yield* journal.write(first, { blocks: [div("park")] }, null);
      yield* search.send({ _tag: "Opened", tag: null });
      yield* search.send({ _tag: "Typed", query: "park" });
      while ((yield* SubscriptionRef.get(search.state)).notes._tag !== "Failed") {
        yield* Effect.sleep(5);
      }
      isBroken = false;
      yield* search.send({ _tag: "Retry" });
      yield* results(first);
    }),
  );
});

it("does not read notes before somebody searches", () => {
  let lists = 0;
  const counting = Layer.effect(
    RecordStore,
    Effect.map(RecordStore, (store) => ({
      ...store,
      list: Effect.suspend(() => {
        lists++;
        return store.list;
      }),
    })),
  ).pipe(Layer.provide(MemoryRecordStore.layer));
  return runTest(
    Effect.gen(function* () {
      const { journal, search, results } = yield* app(counting);
      yield* journal.write(dayFromDate(new Date()), { blocks: [div("hi")] }, null);
      yield* Effect.sleep(20);
      expect(lists).toBe(0);
      yield* search.send({ _tag: "Opened", tag: null });
      yield* search.send({ _tag: "Typed", query: "hi" });
      yield* results(dayFromDate(new Date()));
      expect(lists).toBe(1);
    }),
  );
});
