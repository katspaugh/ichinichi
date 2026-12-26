import { Effect, type Layer } from "effect";
import { BlobId, BlobStore } from "@ichinichi/contracts";
import { describe, expect, it } from "vitest";
import { envelope, runTest } from "./helpers";

const [b1, b2] = ["b1", "b2"].map((id) => BlobId.make(id));

/** Every BlobStore must pass this suite. Each test builds `layer` afresh and empty. */
export function describeBlobStore<E>(name: string, layer: Layer.Layer<BlobStore, E>): void {
  const test = <Failure>(
    title: string,
    body: (store: BlobStore["Service"]) => Effect.Effect<void, Failure>,
  ) => it(title, () => runTest(BlobStore.use(body).pipe(Effect.provide(layer))));

  describe(`BlobStore: ${name}`, () => {
    test("starts empty", Effect.fnUntraced(function* (store) {
      expect(yield* store.get(b1)).toBeNull();
      expect(yield* store.listPending).toEqual([]);
    }));

    test("returns the blob that was stored under an id", Effect.fnUntraced(function* (store) {
      const [first, second] = [envelope("first"), envelope("second")];
      yield* store.put(b1, first, false);
      yield* store.put(b2, second, true);
      expect(yield* store.get(b1)).toEqual(first);
      expect(yield* store.get(b2)).toEqual(second);
    }));

    test("lists a new local blob until it is uploaded", Effect.fnUntraced(function* (store) {
      const sealed = envelope("image");
      yield* store.put(b1, sealed, false);
      yield* store.put(b2, envelope(), false);
      expect([...(yield* store.listPending)].sort()).toEqual([b1, b2]);
      yield* store.markUploaded(b1);
      expect(yield* store.listPending).toEqual([b2]);
      expect(yield* store.get(b1)).toEqual(sealed);
    }));

    test("never lists a blob that came from the server", Effect.fnUntraced(function* (store) {
      yield* store.put(b1, envelope(), true);
      expect(yield* store.listPending).toEqual([]);
    }));

    test("keeps the first version of a blob", Effect.fnUntraced(function* (store) {
      const first = envelope("first");
      yield* store.put(b1, first, false);
      yield* store.put(b1, envelope("second"), false);
      expect(yield* store.get(b1)).toEqual(first);
    }));

    test("stops listing a blob once the server is known to have it", Effect.fnUntraced(function* (store) {
      const sealed = envelope();
      yield* store.put(b1, sealed, false);
      yield* store.put(b1, sealed, true);
      expect(yield* store.listPending).toEqual([]);
    }));

    test("does not upload again what the server has", Effect.fnUntraced(function* (store) {
      const sealed = envelope();
      yield* store.put(b1, sealed, true);
      yield* store.put(b1, sealed, false);
      expect(yield* store.listPending).toEqual([]);
    }));

    test("ignores an upload of a blob it does not have", Effect.fnUntraced(function* (store) {
      yield* store.markUploaded(b1);
      expect(yield* store.get(b1)).toBeNull();
      yield* store.put(b1, envelope(), false);
      expect(yield* store.listPending).toEqual([b1]);
    }));
  });
}
