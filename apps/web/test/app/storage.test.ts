import "fake-indexeddb/auto";
import { BlobStore, JournalCrypto, RecordId } from "@ichinichi/contracts";
import { KeyStore } from "@ichinichi/store";
import { runTest } from "@ichinichi/testing";
import { Context, Effect, Layer } from "effect";
import { expect, it } from "vitest";
import { openStorage } from "../../src/app/storage";

const id = RecordId.make("r");
const freshName = () => `test-${crypto.randomUUID()}`;
/** What one tab gets. */
const tab = (name: string) =>
  Effect.map(Layer.build(openStorage(name)), (context) => ({
    crypto: Context.get(context, JournalCrypto),
    blobs: Context.get(context, BlobStore),
    keys: Context.get(context, KeyStore),
  }));

it("opens the same journal again", () =>
  runTest(
    Effect.gen(function* () {
      const name = freshName();
      const sealed = yield* Effect.scoped(
        Effect.flatMap(tab(name), ({ crypto }) => crypto.seal(id, "hello")),
      );
      const again = yield* tab(name);
      expect(yield* again.crypto.open(id, sealed)).toBe("hello");
    }),
  ));

it("gives two tabs that start at once the same keys", () =>
  runTest(
    Effect.gen(function* () {
      const name = freshName();
      const [one, two] = yield* Effect.all([tab(name), tab(name)], { concurrency: "unbounded" });
      expect(yield* two.crypto.open(id, yield* one.crypto.seal(id, "hello"))).toBe("hello");
    }),
  ));

it("does not start, or replace anything, with keys it cannot read", () =>
  runTest(
    Effect.gen(function* () {
      const name = freshName();
      const damage = Effect.gen(function* () {
        const { keys } = yield* tab(name);
        const stored = yield* keys.load;
        yield* Effect.promise(
          () =>
            new Promise((resolve) => {
              const request = indexedDB.open(`sealed-journal/${name}`);
              request.onsuccess = () => {
                const transaction = request.result.transaction("values", "readwrite");
                transaction.objectStore("values").put({ ...stored, wrappedKey: "?" }, "keys");
                transaction.oncomplete = () => resolve(request.result.close());
              };
            }),
        );
      });
      yield* Effect.scoped(damage);
      const error = yield* Effect.scoped(Effect.flip(tab(name)));
      expect(error).toMatchObject({ _tag: "StoreDamaged", id: "keys" });
    }),
  ));
