// @vitest-environment jsdom
import { BlobId, BlobStore, JournalCrypto, RecordStore, StoreFull } from "@ichinichi/contracts";
import { dayFromDate, previousDay, type Day } from "@ichinichi/core";
import { Journal, layer as journalLayer } from "@ichinichi/journal";
import { FakeCrypto, MemoryBlobStore, MemoryRecordStore, runTest } from "@ichinichi/testing";
import { Context, Deferred, Effect, Fiber, Layer, Option, Stream, SubscriptionRef } from "effect";
import { expect, it, vi } from "vitest";
import { Editors } from "../../src/features/editor";
import { Notices } from "../../src/features/notices";
import { RemoteImages } from "../../src/platform/remoteImages";
import { Today } from "../../src/platform/today";

// Reading an image needs a real browser. The browser tests do that.
vi.mock("../../src/platform/pictures", async () => {
  const { Effect } = await import("effect");
  const picture = { bytes: Uint8Array.from([1]), type: "image/png", width: 4, height: 3 };
  return { showable: () => Effect.succeed(new Blob()), readPicture: () => Effect.succeed(picture) };
});

const today = dayFromDate(new Date());
const rule = '<hr data-timestamp="2026-12-26T07:06:00.000Z" data-label="8:06 AM">';
const p = (text: string) => `<div>${text}</div>`;
const files = [new File(["x"], 'a "b".png')];

/** Whether there is no space for text. */
let isFull = false;

/** Machines take their events from a queue. */
const settled = Effect.sleep(20);

/** For what must happen, however busy the computer is. */
const until = (isDone: () => boolean) =>
  Effect.gen(function* () {
    while (!isDone()) yield* Effect.sleep(5);
  });

/** An app whose storage for images waits for `put`. */
const app = (put: Effect.Effect<void, StoreFull>) =>
  Effect.gen(function* () {
    const slow = Layer.effect(
      BlobStore,
      Effect.map(BlobStore, (store) =>
        BlobStore.of({ ...store, put: (...args) => Effect.andThen(put, store.put(...args)) }),
      ),
    ).pipe(Layer.provide(MemoryBlobStore.layer));
    // Reading a note takes a moment, as in a browser.
    const records = Layer.effect(
      RecordStore,
      Effect.map(RecordStore, (store) =>
        RecordStore.of({
          ...store,
          get: (id) => Effect.delay(store.get(id), 5),
          writeLocal: (...args) =>
            Effect.suspend(() => (isFull ? Effect.fail(new StoreFull()) : store.writeLocal(...args))),
        }),
      ),
    ).pipe(Layer.provide(MemoryRecordStore.layer));
    const context = yield* Layer.build(
      Editors.layer.pipe(
        Layer.provideMerge(Layer.mergeAll(Notices.layer, Today.layer, RemoteImages.layer)),
        Layer.provideMerge(journalLayer),
        Layer.provideMerge(Layer.mergeAll(slow, records, FakeCrypto.layer())),
      ),
    );
    const editors = Context.get(context, Editors);
    const editor = editors.open(today);
    while ((yield* SubscriptionRef.get(editor.state))._tag !== "Open") yield* Effect.sleep(5);
    return {
      editors,
      editor,
      journal: Context.get(context, Journal),
      read: Effect.map(Context.get(context, Journal).read(today), (note) => note?.blocks),
      blobs: Context.get(context, BlobStore),
      notices: Context.get(context, Notices),
      crypto: Context.get(context, JournalCrypto),
      remote: Context.get(context, RemoteImages),
    };
  });

it("stores an image before the note mentions it, and storing everything waits for it", () =>
  runTest(
    Effect.gen(function* () {
      const isReady = yield* Deferred.make<void>();
      const { editors, editor, read, blobs } = yield* app(Deferred.await(isReady));
      const region = { _tag: "Composer", rule } as const;
      yield* editor.send({ _tag: "Edited", region, before: [], after: [p("a")], seq: 1 });
      yield* settled;
      editors.addImages(today, region, { index: 0, block: p("a") }, files);
      // The entry is finished while the image is still on its way.
      yield* editor.send({ _tag: "EntryFinished" });
      const storing = yield* Effect.forkChild(editors.storeAll);
      yield* settled;
      expect(yield* read).toEqual([rule, p("a")]);
      yield* Deferred.succeed(isReady, undefined);
      expect(yield* Fiber.join(storing)).toEqual([]);

      const [id] = yield* blobs.listPending;
      const image = `<img data-image-id="${id}" data-image-type="image/png" alt="a &quot;b&quot;.png" width="4" height="3">`;
      expect(yield* read).toEqual([rule, p("a"), p(image), p("<br>")]);
    }),
  ));

it("names an image that could not be stored, and leaves the note alone", () =>
  runTest(
    Effect.gen(function* () {
      const { editors, read, notices } = yield* app(Effect.fail(new StoreFull()));
      editors.addImages(today, { _tag: "Composer", rule }, null, files);
      expect(yield* editors.storeAll).toEqual([]);
      expect(yield* read).toBeUndefined();
      yield* settled;
      const { notAdded } = yield* SubscriptionRef.get(notices.state);
      expect(notAdded).toMatchObject([{ name: 'a "b".png', error: { _tag: "StoreFull" } }]);
    }),
  ));

it("says that a day is not open yet, and not that it is read only", () =>
  runTest(
    Effect.gen(function* () {
      const { editors, notices } = yield* app(Effect.void);
      // It has just been opened, so its note is still being read.
      editors.addImages(previousDay(today) as Day, { _tag: "Note" }, null, files);
      expect(yield* editors.storeAll).toEqual([]);
      yield* settled;
      const { notAdded } = yield* SubscriptionRef.get(notices.state);
      expect(notAdded).toMatchObject([{ name: 'a "b".png', error: { _tag: "DayNotOpen" } }]);
    }),
  ));

it("tries to store the text again at once, even if an image takes for ever", () =>
  runTest(
    Effect.gen(function* () {
      const isReady = yield* Deferred.make<void>();
      const { editors, editor, read } = yield* app(Deferred.await(isReady));
      const region = { _tag: "Composer", rule } as const;
      editors.addImages(today, region, null, files);
      isFull = true;
      yield* editor.send({ _tag: "Edited", region, before: [], after: [p("a")], seq: 1 });
      yield* settled;
      isFull = false;
      const storing = yield* Effect.forkChild(editors.storeAll);
      yield* settled;
      expect(yield* read).toEqual([rule, p("a")]);
      yield* Deferred.succeed(isReady, undefined);
      expect(yield* Fiber.join(storing)).toEqual([]);
      expect((yield* read)?.join("")).toContain("<img");
    }),
  ));

it("asks before the page closes while an image is being stored", () =>
  runTest(
    Effect.gen(function* () {
      const isReady = yield* Deferred.make<void>();
      const { editors, read } = yield* app(Deferred.await(isReady));
      const asks = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
      expect(asks()).toBe(false);
      editors.addImages(today, { _tag: "Composer", rule }, null, files);
      yield* settled;
      expect(asks()).toBe(true);
      yield* Deferred.succeed(isReady, undefined);
      yield* editors.storeAll;
      expect(asks()).toBe(false);
      expect((yield* read)?.join("")).toContain("<img");
    }),
  ));

it("says that an image from the server could not be kept", () =>
  runTest(
    Effect.gen(function* () {
      const { editors, notices, crypto, remote } = yield* app(Effect.fail(new StoreFull()));
      const id = BlobId.make("theirs");
      const envelope = yield* crypto.sealBlob(id, Uint8Array.from([1]));
      const seen: string[] = [];
      const stop = editors.watchImage(id, "image/png", ({ _tag }) => void seen.push(_tag));
      yield* settled;
      yield* SubscriptionRef.set(remote.fetch, () => Effect.succeed(envelope));
      yield* settled;
      expect(seen).toEqual(["Missing", "Picture"]);
      expect((yield* SubscriptionRef.get(notices.state)).problem).toMatchObject({ _tag: "StoreFull" });
      stop();
    }),
  ));

it("shows the image again when a deleted note is restored", () =>
  runTest(
    Effect.gen(function* () {
      const { editors, editor, journal, read, blobs } = yield* app(Effect.void);
      const region = { _tag: "Composer", rule } as const;
      editors.addImages(today, region, null, files);
      yield* editors.storeAll;
      const before = (yield* read) ?? [];
      expect(before.join("")).toContain("<img");
      const text = before.slice(1);
      yield* editor.send({ _tag: "Edited", region, before: text, after: [], seq: 1 });
      yield* editors.storeAll;
      expect(yield* read).toBeUndefined();

      const removed = yield* journal.removed(today);
      expect(removed).toEqual(before);
      yield* journal.write(today, { blocks: removed ?? [] }, null);
      const isShown = Stream.filter(
        SubscriptionRef.changes(editor.state),
        (state) => state._tag === "Open" && state.text.length === before.length,
      );
      const shown = yield* Stream.runHead(isShown);
      expect(Option.getOrNull(shown)).toMatchObject({ text: before });
      const [id] = yield* blobs.listPending;
      const seen: string[] = [];
      const stop = editors.watchImage(id, "image/png", ({ _tag }) => void seen.push(_tag));
      yield* until(() => seen.length > 0);
      expect(seen).toEqual(["Picture"]);
      stop();
    }),
  ));
