import "fake-indexeddb/auto";
import { BlobStore, JournalCrypto, RecordId } from "@ichinichi/contracts";
import { runTest } from "@ichinichi/testing";
import { Context, Effect, Layer } from "effect";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, expect, it } from "vitest";
import { storage } from "../../src/app/storage";
import { ActiveJournal } from "../../src/features/account/journals";

const id = RecordId.make("r");
/** What one tab gets. */
const tab = Effect.suspend(() =>
  Effect.map(Layer.build(Layer.fresh(storage)), (context) => ({
    crypto: Context.get(context, JournalCrypto),
    blobs: Context.get(context, BlobStore),
    journal: Context.get(context, ActiveJournal),
  })),
);

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

it("opens the same journal again", () =>
  runTest(
    Effect.gen(function* () {
      const sealed = yield* Effect.scoped(
        Effect.flatMap(tab, ({ crypto }) => crypto.seal(id, "hello")),
      );
      const again = yield* tab;
      expect(yield* again.crypto.open(id, sealed)).toBe("hello");
    }),
  ));

it("gives two tabs that start at once the same keys", () =>
  runTest(
    Effect.gen(function* () {
      const [one, two] = yield* Effect.all([tab, tab], { concurrency: "unbounded" });
      expect(yield* two.crypto.open(id, yield* one.crypto.seal(id, "hello"))).toBe("hello");
    }),
  ));

it("does not start, or replace anything, with keys it cannot read", () =>
  runTest(
    Effect.gen(function* () {
      const damage = Effect.gen(function* () {
        const { journal } = yield* tab;
        const stored = yield* journal.keys.load;
        yield* Effect.promise(
          () =>
            new Promise((resolve) => {
              const request = indexedDB.open(`sealed-journal/journal-${journal.id}`);
              request.onsuccess = () => {
                const transaction = request.result.transaction("values", "readwrite");
                transaction.objectStore("values").put({ ...stored, wrappedKey: "?" }, "keys");
                transaction.oncomplete = () => resolve(request.result.close());
              };
            }),
        );
      });
      yield* Effect.scoped(damage);
      const error = yield* Effect.scoped(Effect.flip(tab));
      expect(error).toMatchObject({ _tag: "StoreDamaged", id: "keys" });
    }),
  ));
