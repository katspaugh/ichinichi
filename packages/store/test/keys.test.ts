import { Effect } from "effect";
import { JournalId } from "@ichinichi/contracts";
import { runTest } from "@ichinichi/testing";
import { describe, expect, it } from "vitest";
import { freshName, openTab, putRaw } from "./helpers";

const makeKey = (extractable: boolean) =>
  Effect.promise(() =>
    crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, extractable, ["encrypt", "decrypt"]),
  );

const makeKeys = Effect.fnUntraced(function* (journal: string) {
  return {
    journalId: JournalId.make(journal),
    deviceKey: yield* makeKey(false),
    wrappedKey: { v: 1, ciphertext: "AQID" },
    receipt: null,
  };
});

describe("KeyStore", () => {
  it("is empty on a new device", () =>
    runTest(Effect.gen(function* () {
      const { keys } = yield* openTab(freshName());
      expect(yield* keys.load).toBeNull();
    })));

  it("returns working keys after a restart", () =>
    runTest(Effect.gen(function* () {
      const name = freshName();
      const mine = yield* makeKeys("mine");
      const algorithm = { name: "AES-GCM", iv: new Uint8Array(12) };
      const secret = Uint8Array.of(4, 5, 6);
      const sealed = yield* Effect.promise(() =>
        crypto.subtle.encrypt(algorithm, mine.deviceKey, secret),
      );
      yield* Effect.scoped(Effect.flatMap(openTab(name), ({ keys }) => keys.saveFirst(mine)));

      const loaded = yield* Effect.flatMap(openTab(name), ({ keys }) => keys.load);
      if (!loaded) throw new Error("the keys are gone");
      expect(loaded).toMatchObject({ journalId: "mine", wrappedKey: mine.wrappedKey });
      expect(loaded.deviceKey.extractable).toBe(false);
      const opened = yield* Effect.promise(() =>
        crypto.subtle.decrypt(algorithm, loaded.deviceKey, sealed),
      );
      expect(new Uint8Array(opened)).toEqual(secret);
    })));

  it("gives two tabs starting at once the same keys", () =>
    runTest(Effect.gen(function* () {
      const name = freshName();
      const [a, b] = yield* Effect.all([openTab(name), openTab(name)]);
      const [first, second] = yield* Effect.all(
        [
          Effect.flatMap(makeKeys("a"), a.keys.saveFirst),
          Effect.flatMap(makeKeys("b"), b.keys.saveFirst),
        ],
        { concurrency: "unbounded" },
      );
      expect(first.journalId).toBe(second.journalId);
      expect((yield* a.keys.load)?.journalId).toBe(first.journalId);
    })));

  it("keeps a receipt beside the keys", () =>
    runTest(Effect.gen(function* () {
      const name = freshName();
      const { keys } = yield* openTab(name);
      expect((yield* Effect.exit(keys.saveReceipt("early")))._tag).toBe("Failure");
      yield* Effect.flatMap(makeKeys("mine"), keys.saveFirst);
      yield* keys.saveReceipt({ sealed: "proof" });
      const reopened = yield* openTab(name);
      expect(yield* reopened.keys.load).toMatchObject({
        journalId: "mine",
        receipt: { sealed: "proof" },
      });
      yield* reopened.keys.saveReceipt(null);
      expect((yield* keys.load)?.receipt).toBeNull();
    })));

  it("refuses a device key that could be copied out", () =>
    runTest(Effect.gen(function* () {
      const { keys } = yield* openTab(freshName());
      const leaky = { ...(yield* makeKeys("mine")), deviceKey: yield* makeKey(true) };
      const exit = yield* Effect.exit(keys.saveFirst(leaky));
      expect(exit._tag).toBe("Failure");
      expect(yield* keys.load).toBeNull();
    })));

  it("checks the keys it is about to store, not those it was first given", () =>
    runTest(Effect.gen(function* () {
      const { keys } = yield* openTab(freshName());
      const mine = yield* makeKeys("mine");
      const save = keys.saveFirst(mine);
      mine.deviceKey = yield* makeKey(true);
      expect((yield* Effect.exit(save))._tag).toBe("Failure");
      expect(yield* keys.load).toBeNull();
    })));

  it("reports damaged keys and does not replace them", () =>
    runTest(Effect.gen(function* () {
      const name = freshName();
      const { keys } = yield* openTab(name);
      yield* putRaw(name, "values", { journalId: "mine" }, "keys");
      expect(yield* Effect.flip(keys.load)).toMatchObject({ _tag: "StoreDamaged", id: "keys" });
      const replace = Effect.flatMap(makeKeys("new"), keys.saveFirst);
      expect(yield* Effect.flip(replace)).toMatchObject({ _tag: "StoreDamaged" });
    })));
});
