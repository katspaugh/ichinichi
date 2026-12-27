// @vitest-environment jsdom
import { BlobStore, RecordStore, StoreFull } from "@ichinichi/contracts";
import { dayFromDate, previousDay, type Day } from "@ichinichi/core";
import { Journal, layer as journalLayer } from "@ichinichi/journal";
import { FakeCrypto, MemoryBlobStore, MemoryRecordStore, runTest } from "@ichinichi/testing";
import { Context, Deferred, Effect, Fiber, Layer, SubscriptionRef } from "effect";
import { expect, it, vi } from "vitest";
import { Editors } from "../../src/features/editor";
import { Notices } from "../../src/features/notices";
import { RemoteImages } from "../../src/platform/remoteImages";
import { Today } from "../../src/platform/today";

// Reading an image needs a real browser. The browser tests do that.
vi.mock("../../src/platform/pictures", async () => {
  const { Effect } = await import("effect");
  const picture = { bytes: Uint8Array.from([1]), type: "image/png", width: 4, height: 3 };
  return { showable: () => Effect.die("not needed here"), readPicture: () => Effect.succeed(picture) };
});

const today = dayFromDate(new Date());
const rule = '<hr data-timestamp="2026-12-26T07:06:00.000Z" data-label="8:06 AM">';
const p = (text: string) => `<div>${text}</div>`;
const files = [new File(["x"], 'a "b".png')];

/** Machines take their events from a queue. */
const settled = Effect.sleep(20);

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
        RecordStore.of({ ...store, get: (id) => Effect.delay(store.get(id), 5) }),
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
      read: Effect.map(Context.get(context, Journal).read(today), (note) => note?.blocks),
      blobs: Context.get(context, BlobStore),
      notices: Context.get(context, Notices),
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
      expect(notAdded).toMatchObject({ names: ['a "b".png'], error: { _tag: "StoreFull" } });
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
      expect(notAdded).toMatchObject({ names: ['a "b".png'], error: { _tag: "DayNotOpen" } });
    }),
  ));
