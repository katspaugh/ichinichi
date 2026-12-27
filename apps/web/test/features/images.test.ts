import { BlobId, BlobStore, JournalCrypto, Offline, type Envelope } from "@ichinichi/contracts";
import { FakeCrypto, MemoryBlobStore, runTest } from "@ichinichi/testing";
import { Deferred, Effect, Layer, Stream, type Scope } from "effect";
import { describe, expect, it } from "vitest";
import { Images, type Shown } from "../../src/features/editor/images";
import { RemoteImages, type FetchImage } from "../../src/platform/remoteImages";

const id = BlobId.make("image");
const bytes = Uint8Array.from([1, 2, 3]);
const layer = Images.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(MemoryBlobStore.layer, FakeCrypto.layer(), RemoteImages.layer)),
);
const seal = Effect.flatMap(JournalCrypto, (crypto) => crypto.sealBlob(id, bytes));

/** Collects what is shown for an image until `count` states have come, with `body` after the first. */
const watching = <A, E, R>(count: number, body: Effect.Effect<A, E, R>, type = "image/png") =>
  Effect.gen(function* () {
    const images = yield* Images;
    const seen: Shown[] = [];
    yield* Effect.forkScoped(
      Stream.runForEach(images.watch(id, type), (one) => Effect.sync(() => void seen.push(one))),
    );
    while (seen.length < 1) yield* Effect.sleep(5);
    yield* body;
    while (seen.length < count) yield* Effect.sleep(5);
    return seen;
  });
const tags = (seen: ReadonlyArray<Shown>) => seen.map(({ _tag }) => _tag);
const test = <E>(body: Effect.Effect<void, E, Layer.Success<typeof layer> | Scope.Scope>) =>
  runTest(Effect.scoped(body.pipe(Effect.provide(layer))));

describe("showing an image", () => {
  it("opens one that is on this device", () =>
    test(
      Effect.gen(function* () {
        yield* (yield* BlobStore).put(id, yield* seal, false);
        const seen = yield* watching(1, Effect.void);
        expect(tags(seen)).toEqual(["Picture"]);
        const [picture] = seen;
        if (picture._tag !== "Picture") throw new Error("No picture");
        expect(picture.blob.type).toBe("image/png");
        expect(new Uint8Array(yield* Effect.promise(() => picture.blob.arrayBuffer()))).toEqual(bytes);
      }),
    ));

  it("never gives a file a type that could run as a page", () =>
    test(
      Effect.gen(function* () {
        yield* (yield* BlobStore).put(id, yield* seal, false);
        for (const type of ["image/svg+xml", "text/html", ""]) {
          const [picture] = yield* watching(1, Effect.void, type);
          expect(picture).toMatchObject({ _tag: "Picture", blob: { type: "application/octet-stream" } });
        }
      }),
    ));

  it("says that one is damaged", () =>
    test(
      Effect.gen(function* () {
        const other = yield* (yield* JournalCrypto).sealBlob(BlobId.make("other"), bytes);
        yield* (yield* BlobStore).put(id, other, false);
        expect(tags(yield* watching(1, Effect.void))).toEqual(["Failed"]);
      }),
    ));

  it("waits for sync, fetches it, and keeps it as uploaded", () =>
    test(
      Effect.gen(function* () {
        const remote = yield* RemoteImages;
        const envelope = yield* seal;
        const seen = yield* watching(2, remote.provideWhileOpen(() => Effect.succeed(envelope)));
        expect(tags(seen)).toEqual(["Missing", "Picture"]);
        const store = yield* BlobStore;
        expect(yield* store.get(id)).toEqual(envelope);
        expect(yield* store.listPending).toEqual([]);
      }),
    ));

  it.each<[string, FetchImage]>([
    ["the server does not have it", () => Effect.succeed(null)],
    ["there is no connection", () => Effect.fail(new Offline())],
  ])("tries again with the next source when %s", (_, answer) =>
    test(
      Effect.gen(function* () {
        const remote = yield* RemoteImages;
        const envelope = yield* seal;
        const wasAsked = yield* Deferred.make<void>();
        const first: FetchImage = (one) =>
          Effect.andThen(Deferred.succeed(wasAsked, undefined), answer(one));
        const seen = yield* watching(
          2,
          Effect.gen(function* () {
            yield* remote.provideWhileOpen(first);
            yield* Deferred.await(wasAsked);
            yield* remote.provideWhileOpen(() => Effect.succeed(envelope));
          }),
        );
        expect(tags(seen)).toEqual(["Missing", "Picture"]);
      }),
    ));

  it("does not keep an answer that is not the image", () =>
    test(
      Effect.gen(function* () {
        const wrong: Envelope = yield* (yield* JournalCrypto).sealBlob(BlobId.make("other"), bytes);
        yield* (yield* RemoteImages).provideWhileOpen(() => Effect.succeed(wrong));
        expect(tags(yield* watching(1, Effect.void))).toEqual(["Failed"]);
        expect(yield* (yield* BlobStore).get(id)).toBeNull();
      }),
    ));
});
