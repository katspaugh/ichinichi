import {
  BlobId,
  BlobStore,
  JournalCrypto,
  KeyId,
  Offline,
  RecordId,
  RecordStore,
  StoreUnavailable,
  type Envelope,
} from "@ichinichi/contracts";
import { parseDay, type Day } from "@ichinichi/core";
import { Journal, layer as journalLayer } from "@ichinichi/journal";
import { FakeCrypto, MemoryBlobStore, MemoryRecordStore, runTest } from "@ichinichi/testing";
import { Context, Effect, Layer, SubscriptionRef } from "effect";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import { Export } from "../../../src/features/export/service";
import { RemoteImages, type FetchImage } from "../../../src/platform/remoteImages";
import { Today } from "../../../src/platform/today";

const day = (text: string) => parseDay(text) as Day;
const p = (text: string) => `<div>${text}</div>`;
const photo = Uint8Array.of(0xff, 0xd8, 1, 2, 3);
const image = (id: string, type = "image/jpeg", alt = "cat.jpg") =>
  `<div><img data-image-id="${id}" data-image-type="${type}" alt="${alt}"></div>`;

const support = Effect.fnUntraced(function* (
  change: (store: RecordStore["Service"]) => Partial<RecordStore["Service"]> = () => ({}),
) {
  const saved: { name: string; blob: Blob }[] = [];
  const store = Layer.effect(
    RecordStore,
    Effect.map(RecordStore, (real) => RecordStore.of({ ...real, ...change(real) })),
  ).pipe(Layer.provide(MemoryRecordStore.layer));
  const context = yield* Layer.build(
    Export.layerWith((blob, name) => Effect.sync(() => void saved.push({ blob, name }))).pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          journalLayer,
          RemoteImages.layer,
          Layer.effect(
            Today,
            Effect.map(SubscriptionRef.make(day("27-12-2026")), (ref) => Today.of({ day: ref })),
          ),
        ),
      ),
      Layer.provideMerge(Layer.mergeAll(store, MemoryBlobStore.layer, FakeCrypto.layer())),
    ),
  );
  const crypto = Context.get(context, JournalCrypto);
  const blobs = Context.get(context, BlobStore);
  const actor = Context.get(context, Export);

  return {
    journal: Context.get(context, Journal),
    store: Context.get(context, RecordStore),
    crypto,
    blobs,
    saved,
    remote: (fetch: FetchImage) => Context.get(context, RemoteImages).provideWhileOpen(fetch),
    addImage: Effect.fnUntraced(function* (id: string, bytes = photo) {
      const blobId = BlobId.make(id);
      yield* blobs.put(blobId, yield* crypto.sealBlob(blobId, bytes), false);
    }),
    /** Exports, and gives the end state and the files. */
    export: Effect.gen(function* () {
      yield* actor.send({ _tag: "Asked" });
      let state = yield* SubscriptionRef.get(actor.state);
      while (state._tag === "Idle" || state._tag === "Running") {
        yield* Effect.sleep(2);
        state = yield* SubscriptionRef.get(actor.state);
      }
      const blob = saved.at(-1)?.blob;
      const bytes = blob ? new Uint8Array(yield* Effect.promise(() => blob.arrayBuffer())) : null;
      const files = bytes ? unzipSync(bytes) : {};
      const text = (name: string) => files[name] && strFromU8(files[name]);
      return { state, files, names: Object.keys(files).sort(), text };
    }),
  };
});
/** Sealed by a key that this device does not have. */
const locked: Envelope = {
  v: 1,
  keyId: KeyId.make("other-key"),
  nonce: Uint8Array.of(1),
  ciphertext: Uint8Array.of(1),
};

describe("the archive", () => {
  it("has one Markdown file for each note, and is named after today", () =>
    runTest(
      Effect.gen(function* () {
        const app = yield* support();
        yield* app.journal.write(day("16-03-2026"), { blocks: [p("Hello world")] }, null);
        yield* app.journal.write(day("02-01-2025"), { blocks: ["<h1>Title</h1>", p("x")] }, null);
        const { state, names, text } = yield* app.export;
        expect(names).toEqual(["2025-01-02.md", "2026-03-16.md"]);
        expect(text("2026-03-16.md")).toBe("Hello world");
        expect(text("2025-01-02.md")).toBe("# Title\n\nx");
        expect(app.saved).toMatchObject([
          { name: "ichinichi-export-2026-12-27.zip", blob: { type: "application/zip" } },
        ]);
        expect(state).toMatchObject({ _tag: "Done", notes: 2, missing: [] });
      }),
    ));

  it("is not made when there are no notes, deleted ones included", () =>
    runTest(
      Effect.gen(function* () {
        const app = yield* support();
        const note = yield* app.journal.write(day("16-03-2026"), { blocks: [p("gone")] }, null);
        yield* app.journal.write(day("16-03-2026"), { blocks: [] }, note);
        const { state } = yield* app.export;
        expect(app.saved).toEqual([]);
        expect(state).toMatchObject({ _tag: "Done", notes: 0, missing: [] });
      }),
    ));

  it("has the images, each once, and the notes show them", () =>
    runTest(
      Effect.gen(function* () {
        const app = yield* support();
        yield* app.addImage("one");
        yield* app.addImage("two", Uint8Array.of(9));
        yield* app.journal.write(
          day("16-03-2026"),
          { blocks: [p("a"), image("one"), image("two", "image/png", "dog")] },
          null,
        );
        yield* app.journal.write(day("17-03-2026"), { blocks: [image("one")] }, null);
        const { names, files, text, state } = yield* app.export;
        expect(names).toEqual([
          "2026-03-16.md",
          "2026-03-17.md",
          "images/2026-03-16-1.jpg",
          "images/2026-03-16-2.png",
        ]);
        expect(files["images/2026-03-16-1.jpg"]).toEqual(photo);
        expect(text("2026-03-16.md")).toBe(
          "a\n\n![cat.jpg](images/2026-03-16-1.jpg)\n\n![dog](images/2026-03-16-2.png)",
        );
        expect(text("2026-03-17.md")).toBe("![cat.jpg](images/2026-03-16-1.jpg)");
        expect(state).toMatchObject({ missing: [] });
      }),
    ));

  it("gets images that only the server has", () =>
    runTest(
      Effect.gen(function* () {
        const app = yield* support();
        const id = BlobId.make("far");
        const sealed = yield* app.crypto.sealBlob(id, photo);
        yield* app.remote((asked) => Effect.succeed(asked === id ? sealed : null));
        yield* app.journal.write(day("16-03-2026"), { blocks: [image("far")] }, null);
        const { files, state } = yield* app.export;
        expect(files["images/2026-03-16-1.jpg"]).toEqual(photo);
        expect(state).toMatchObject({ missing: [] });
      }),
    ));
});

describe("what could not be read", () => {
  it("is listed for images, and their place in the note is marked", () =>
    runTest(
      Effect.gen(function* () {
        const app = yield* support();
        yield* app.blobs.put(BlobId.make("locked"), locked, false);
        yield* app.journal.write(
          day("16-03-2026"),
          { blocks: [p("a"), image("lost"), image("locked", "image/png", "dog")] },
          null,
        );
        const { state, names, text } = yield* app.export;
        expect(state).toMatchObject({
          notes: 1,
          missing: [
            { _tag: "Image", day: "16-03-2026", name: "cat.jpg", reason: { _tag: "NoImage" } },
            { _tag: "Image", day: "16-03-2026", name: "dog", reason: { _tag: "UnknownKey" } },
          ],
        });
        expect(names).toEqual(["2026-03-16.md", "not-exported.txt"]);
        expect(text("2026-03-16.md")).toBe("a\n\n<!-- image: lost -->\n\n<!-- image: locked -->");
        expect(text("not-exported.txt")).toBe(
          [
            "These could not be read, so they are not in this export:",
            "",
            "- Image cat.jpg of 2026-03-16: It is not on this device.",
            "- Image dog of 2026-03-16: This was encrypted with a key that is not on this device yet.",
            "",
          ].join("\n"),
        );
      }),
    ));

  it("is listed for an image with an odd id, which is not looked for anywhere", () =>
    runTest(
      Effect.gen(function* () {
        const app = yield* support();
        const fetch = vi.fn<FetchImage>(() => Effect.succeed(null));
        yield* app.remote(fetch);
        yield* app.journal.write(day("16-03-2026"), { blocks: [p("a"), image("../x")] }, null);
        const { state, text } = yield* app.export;
        expect(state).toMatchObject({
          _tag: "Done",
          missing: [{ _tag: "Image", reason: { _tag: "NoImage" } }],
        });
        expect(text("2026-03-16.md")).toContain("a");
        expect(fetch).not.toHaveBeenCalled();
      }),
    ));

  it("says when an image is only missing because the server cannot be reached", () =>
    runTest(
      Effect.gen(function* () {
        const app = yield* support();
        yield* app.remote(() => Effect.fail(new Offline()));
        yield* app.journal.write(day("16-03-2026"), { blocks: [image("far")] }, null);
        expect((yield* app.export).state).toMatchObject({
          missing: [{ _tag: "Image", reason: { _tag: "Offline" } }],
        });
      }),
    ));

  it("is listed for notes, also when nothing else is left to export", () =>
    runTest(
      Effect.gen(function* () {
        const app = yield* support();
        yield* app.store.writeLocal(RecordId.make("a"), locked, 0);
        const { state } = yield* app.export;
        expect(app.saved).toEqual([]);
        expect(state).toMatchObject({
          notes: 0,
          missing: [{ _tag: "Note", day: null, reason: { _tag: "UnknownKey" } }],
        });
      }),
    ));

  it("is listed for records that the store itself cannot understand", () =>
    runTest(
      Effect.gen(function* () {
        const app = yield* support(() => ({ damaged: Effect.succeed(["broken"]) }));
        yield* app.journal.write(day("16-03-2026"), { blocks: [p("fine")] }, null);
        const { state, names } = yield* app.export;
        expect(names).toEqual(["2026-03-16.md", "not-exported.txt"]);
        expect(state).toMatchObject({
          missing: [{ _tag: "Note", day: null, reason: { _tag: "StoreDamaged" } }],
        });
      }),
    ));

  it("is listed for a newer version from another device, next to the older text", () =>
    runTest(
      Effect.gen(function* () {
        const app = yield* support();
        yield* app.journal.write(day("16-03-2026"), { blocks: [p("older")] }, null);
        const [{ recordId }] = yield* app.store.list;
        yield* app.store.receive([
          { recordId, seq: 1, envelope: locked },
          { recordId: RecordId.make("only there"), seq: 2, envelope: locked },
        ]);
        const { state, text } = yield* app.export;
        expect(text("2026-03-16.md")).toBe("older");
        expect(state).toMatchObject({
          missing: [
            { _tag: "NewerVersion", day: "16-03-2026", reason: { _tag: "UnknownKey" } },
            { _tag: "Note", day: null, reason: { _tag: "UnknownKey" } },
          ],
        });
      }),
    ));

  it.each([
    ["alone", []],
    ["beside the right one of that day", [p("right")]],
  ])("is listed for a note that lies under the name of another, %s", (_, blocks) =>
    runTest(
      Effect.gen(function* () {
        const app = yield* support();
        const elsewhere = yield* support();
        yield* elsewhere.journal.write(day("16-03-2026"), { blocks: [p("moved")] }, null);
        const [{ recordId }] = yield* elsewhere.store.list;
        const right = (yield* elsewhere.store.get(recordId))?.local as Envelope;
        const wrong = RecordId.make("wrong place");
        const text = yield* app.crypto.open(recordId, right);
        yield* app.store.writeLocal(wrong, yield* app.crypto.seal(wrong, text), 0);
        if (blocks.length > 0) yield* app.journal.write(day("16-03-2026"), { blocks }, null);
        const { state, text: read } = yield* app.export;
        expect(state).toMatchObject({
          notes: blocks.length,
          missing: [{ _tag: "Note", day: "16-03-2026", reason: { _tag: "MalformedNote" } }],
        });
        if (blocks.length > 0) expect(read("2026-03-16.md")).toBe("right");
      }),
    ),
  );

  it("fails as a whole only when storage cannot be read at all", () =>
    runTest(
      Effect.gen(function* () {
        const app = yield* support(() => ({
          list: Effect.fail(new StoreUnavailable({ cause: "gone" })),
        }));
        expect((yield* app.export).state).toMatchObject({
          _tag: "Failed",
          error: { _tag: "StoreUnavailable" },
        });
        expect(app.saved).toEqual([]);
      }),
    ));
});
