import { JournalCrypto, JournalId, RecordStore, StoreFull } from "@ichinichi/contracts";
import { dayFromDate, previousDay, type Day } from "@ichinichi/core";
import { Journal, layer as journalLayer } from "@ichinichi/journal";
import { FakeCrypto, makeMemoryServer, MemoryBlobStore, MemoryRecordStore, runTest, syncOnce } from "@ichinichi/testing";
import { Context, Effect, Layer, SubscriptionRef } from "effect";
import { expect, it, vi } from "vitest";
import { Calendar } from "../../src/features/calendar";
import { Editors } from "../../src/features/editor";
import { Notices } from "../../src/features/notices";
import { RemoteImages } from "../../src/platform/remoteImages";
import { Today } from "../../src/platform/today";

const today = dayFromDate(new Date());
const p = (text: string) => `<div>${text}</div>`;
const edit = (before: string[], after: string[], seq = 1) =>
  ({ _tag: "Edited", region: { _tag: "Note" }, before, after, seq }) as const;

const images = Layer.mergeAll(MemoryBlobStore.layer, RemoteImages.layer);
const services = Layer.mergeAll(Calendar.layer, Editors.layer).pipe(
  Layer.provideMerge(Layer.mergeAll(Notices.layer, Today.layer)),
  Layer.provideMerge(journalLayer),
  Layer.provideMerge(images),
  Layer.provideMerge(Layer.mergeAll(MemoryRecordStore.layer, FakeCrypto.layer())),
);

const device = Effect.gen(function* () {
  const context = yield* Layer.build(services);
  const journal = Context.get(context, Journal);
  const store = Context.get(context, RecordStore);
  return {
    journal,
    store,
    crypto: Context.get(context, JournalCrypto),
    calendar: Context.get(context, Calendar),
    editors: Context.get(context, Editors),
    notices: Context.get(context, Notices),
  };
});

/** Waits until a machine reaches a state. */
const until = <A>(ref: SubscriptionRef.SubscriptionRef<A>, reached: (state: A) => boolean) =>
  Effect.gen(function* () {
    while (!reached(yield* SubscriptionRef.get(ref))) yield* Effect.sleep(5);
    return yield* SubscriptionRef.get(ref);
  });

it("stores what is typed, marks the day, and removes the mark when it is cleared", () =>
  runTest(
    Effect.gen(function* () {
      const { editors, calendar, journal } = yield* device;
      const editor = editors.open(today);
      yield* until(editor.state, (state) => state._tag === "Open");
      yield* editor.send(edit([], [p("hi")]));
      yield* until(calendar.state, (state) => state._tag === "Ready" && state.notes.has(today));
      expect((yield* journal.read(today))?.blocks).toEqual([p("hi")]);

      yield* editor.send(edit([p("hi")], ["<div><br></div>"], 2));
      yield* until(calendar.state, (state) => state._tag === "Ready" && !state.notes.has(today));
      expect(yield* journal.read(today)).toBeNull();
    }),
  ));

it("gives one editor per day, which keeps its state", () =>
  runTest(
    Effect.gen(function* () {
      const { editors } = yield* device;
      expect(editors.open(today)).toBe(editors.open(today));
      expect(editors.open(previousDay(today) as Day)).not.toBe(editors.open(today));
    }),
  ));

it("shows a change that arrives from another device, and says when both were kept", () =>
  runTest(
    Effect.gen(function* () {
      const server = yield* makeMemoryServer;
      const [phone, laptop] = [yield* device, yield* device];
      const sync = ({ store, journal }: typeof phone) =>
        Effect.andThen(syncOnce(store, server.remote, JournalId.make("j")), journal.absorb);
      const editor = phone.editors.open(today);
      yield* until(editor.state, (state) => state._tag === "Open");
      yield* editor.send(edit([], [p("phone")]));
      yield* until(editor.state, (state) => state._tag === "Open" && state.base !== null);
      yield* laptop.journal.write(today, { blocks: [p("laptop")] }, null);
      yield* sync(laptop);
      yield* sync(phone);
      const state = yield* until(
        editor.state,
        (one) => one._tag === "Open" && one.text.length === 2,
      );
      expect(state).toMatchObject({ text: [p("laptop"), p("phone")] });
      const notices = yield* until(phone.notices.state, ({ keptBoth }) => keptBoth.length > 0);
      expect(notices.keptBoth).toEqual([today]);
    }),
  ));

it("keeps the text and tries again when the device is full", () => {
  let isFull = true;
  const flaky = Layer.effect(
    RecordStore,
    Effect.flatMap(RecordStore, (store) =>
      Effect.succeed({
        ...store,
        writeLocal: (...args: Parameters<typeof store.writeLocal>) =>
          Effect.suspend(() => (isFull ? Effect.fail(new StoreFull()) : store.writeLocal(...args))),
      }),
    ),
  ).pipe(Layer.provide(MemoryRecordStore.layer));
  return runTest(
    Effect.gen(function* () {
      const context = yield* Layer.build(
        Editors.layer.pipe(
          Layer.provideMerge(Layer.mergeAll(Notices.layer, Today.layer)),
          Layer.provideMerge(journalLayer),
          Layer.provideMerge(images),
          Layer.provide(Layer.mergeAll(flaky, FakeCrypto.layer())),
        ),
      );
      const editor = Context.get(context, Editors).open(today);
      yield* until(editor.state, (state) => state._tag === "Open");
      yield* editor.send(edit([], [p("hi")]));
      const failed = yield* until(
        editor.state,
        (state) => state._tag === "Open" && state.save._tag === "Failed",
      );
      expect(failed).toMatchObject({ text: [p("hi")] });
      isFull = false;
      yield* editor.send({ _tag: "Retry" });
      yield* until(editor.state, (state) => state._tag === "Open" && state.save._tag === "Idle");
      expect((yield* Context.get(context, Journal).read(today))?.blocks).toEqual([p("hi")]);
    }),
  );
});

it("stores everything before the app closes its journal", () =>
  runTest(
    Effect.gen(function* () {
      const disk = Context.make(RecordStore, yield* Effect.map(device, ({ store }) => store));
      const run = Effect.gen(function* () {
        const context = yield* Layer.build(
          Editors.layer.pipe(
            Layer.provideMerge(Layer.mergeAll(Notices.layer, Today.layer)),
            Layer.provideMerge(journalLayer),
            Layer.provideMerge(images),
            Layer.provide(Layer.mergeAll(Layer.succeedContext(disk), FakeCrypto.layer())),
          ),
        );
        return { editors: Context.get(context, Editors), journal: Context.get(context, Journal) };
      });
      yield* Effect.scoped(
        Effect.gen(function* () {
          const editor = (yield* run).editors.open(today);
          yield* until(editor.state, (state) => state._tag === "Open");
          yield* editor.send(edit([], [p("a")]));
          yield* editor.send(edit([p("a")], [p("ab")], 2));
        }),
      );
      expect((yield* (yield* run).journal.read(today))?.blocks).toEqual([p("ab")]);
    }),
  ));

it("can be asked to store everything now, and names the days it could not store", () => {
  let isFull = true;
  const flaky = Layer.effect(
    RecordStore,
    Effect.map(RecordStore, (store) => ({
      ...store,
      writeLocal: (...args: Parameters<typeof store.writeLocal>) =>
        Effect.suspend(() => (isFull ? Effect.fail(new StoreFull()) : store.writeLocal(...args))),
    })),
  ).pipe(Layer.provide(MemoryRecordStore.layer));
  return runTest(
    Effect.gen(function* () {
      const context = yield* Layer.build(
        Editors.layer.pipe(
          Layer.provideMerge(Layer.mergeAll(Notices.layer, Today.layer)),
          Layer.provideMerge(journalLayer),
          Layer.provideMerge(images),
          Layer.provide(Layer.mergeAll(flaky, FakeCrypto.layer())),
        ),
      );
      const editors = Context.get(context, Editors);
      const editor = editors.open(today);
      editors.open(previousDay(today) as Day);
      yield* until(editor.state, (state) => state._tag === "Open");
      yield* editor.send(edit([], [p("a")]));
      expect(yield* editors.storeAll).toEqual([today]);
      isFull = false;
      yield* editor.send(edit([p("a")], [p("ab")], 2));
      expect(yield* editors.storeAll).toEqual([]);
      expect((yield* Context.get(context, Journal).read(today))?.blocks).toEqual([p("ab")]);
    }),
  );
});

it("closes although storage never answers, and keeps the text for the next start", () => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    get length() {
      return kept.size;
    },
    key: (index: number) => [...kept.keys()][index] ?? null,
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  let isStalled = true;
  return runTest(
    Effect.gen(function* () {
      const store = yield* Effect.map(device, (one) => one.store);
      const stalling = Layer.succeed(RecordStore, {
        ...store,
        writeLocal: (...args: Parameters<typeof store.writeLocal>) =>
          Effect.suspend(() => (isStalled ? Effect.never : store.writeLocal(...args))),
      });
      const app = Layer.build(
        Editors.layer.pipe(
          Layer.provideMerge(Layer.mergeAll(Notices.layer, Today.layer)),
          Layer.provideMerge(journalLayer),
          Layer.provideMerge(images),
          Layer.provide(Layer.mergeAll(stalling, FakeCrypto.layer())),
        ),
      );
      const advance = (time: number) => Effect.promise(() => vi.advanceTimersByTimeAsync(time));
      let isClosed = false;
      yield* Effect.scoped(
        Effect.gen(function* () {
          const editor = Context.get(yield* app, Editors).open(today);
          while ((yield* SubscriptionRef.get(editor.state))._tag !== "Open") yield* advance(5);
          yield* editor.send(edit([], [p("precious")]));
        }),
      ).pipe(
        Effect.andThen(Effect.sync(() => (isClosed = true))),
        Effect.forkScoped({ startImmediately: true }),
      );
      yield* advance(4_000);
      expect(isClosed).toBe(false);
      yield* advance(2_000);
      expect(isClosed).toBe(true);
      expect(kept.size).toBe(1);

      isStalled = false;
      const journal = Context.get(yield* app, Journal);
      while (kept.size > 0) yield* advance(5);
      expect((yield* journal.read(today))?.blocks).toEqual([p("precious")]);
    }),
    { seconds: 60 },
  ).finally(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
});
