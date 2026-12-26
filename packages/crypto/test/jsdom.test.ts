// @vitest-environment jsdom
import { JournalCrypto, JournalId, RecordId } from "@ichinichi/contracts";
import { runTest } from "@ichinichi/testing";
import { Effect } from "effect";
import { expect, it } from "vitest";
import { createDeviceKey, createJournalKey, layer, unwrapForDevice, wrapForDevice } from "../src/index";

// Component tests run here. jsdom replaces DOMException, but WebCrypto stays Node's.
it("reports a wrong key and damaged data as errors, not as crashes", () =>
  runTest(
    Effect.gen(function* () {
      const key = yield* createJournalKey;
      const slot = yield* wrapForDevice(key, yield* createDeviceKey);
      const wrong = yield* Effect.flip(unwrapForDevice(slot, yield* createDeviceKey));
      expect(wrong).toMatchObject({ _tag: "WrongSecret" });

      const crypto = yield* Effect.provide(JournalCrypto, layer(JournalId.make("j"), key));
      const sealed = yield* crypto.seal(RecordId.make("one"), "text");
      const moved = yield* Effect.flip(crypto.open(RecordId.make("two"), sealed));
      expect(moved).toMatchObject({ _tag: "Tampered" });
    }),
  ));
