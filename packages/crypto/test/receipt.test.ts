import { JournalId } from "@ichinichi/contracts";
import { runTest } from "@ichinichi/testing";
import { Effect, Redacted, Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  confirmRecoveryKey,
  createJournalKey,
  createReceipt,
  createRecoveryKey,
  KeySlot,
  parseRecoveryKey,
  permitFromReceipt,
  SyncReceipt,
  unwrapWithRecoveryKey,
} from "../src/index";
import { JOURNAL_ID, RECEIPT, RECOVERY_KEY, RECOVERY_SLOT } from "./vectors";

const journalId = JournalId.make(JOURNAL_ID);
const decode = Schema.decodeUnknownEffect(SyncReceipt);
const encode = Schema.encodeEffect(SyncReceipt);

/** The journal key that `RECEIPT` was made with. */
const fixedKey = Effect.gen(function* () {
  const slot = yield* Schema.decodeUnknownEffect(KeySlot)(RECOVERY_SLOT);
  return yield* unwrapWithRecoveryKey(slot, yield* parseRecoveryKey(RECOVERY_KEY));
});

const outcome = (...args: Parameters<typeof permitFromReceipt>) =>
  permitFromReceipt(...args).pipe(
    Effect.match({
      onFailure: (error): string => error._tag,
      onSuccess: (permit) => permit.journalId,
    }),
  );

describe("a sync receipt", () => {
  it("gives the permit back later, also after a trip through JSON", () =>
    runTest(
      Effect.gen(function* () {
        const key = yield* createJournalKey;
        const shown = yield* createRecoveryKey;
        const permit = yield* confirmRecoveryKey(journalId, shown, Redacted.value(shown));
        const stored = JSON.stringify(yield* encode(yield* createReceipt(permit, key)));
        expect(yield* outcome(journalId, key, yield* decode(JSON.parse(stored)))).toBe(journalId);
      }),
    ));

  it("still works when it was stored by an earlier build", () =>
    runTest(
      Effect.gen(function* () {
        expect(yield* outcome(journalId, yield* fixedKey, yield* decode(RECEIPT))).toBe(journalId);
      }),
    ));

  it("is refused for another journal, for another key, or when altered", () =>
    runTest(
      Effect.gen(function* () {
        const key = yield* fixedKey;
        const receipt = yield* decode(RECEIPT);
        expect(yield* outcome(JournalId.make("journal-2"), key, receipt)).toBe("InvalidReceipt");
        expect(yield* outcome(journalId, yield* createJournalKey, receipt)).toBe("InvalidReceipt");
        for (const change of [
          { nonce: "" },
          { nonce: "CAgICAgICAgICAgJ" },
          { proof: "" },
          { proof: Buffer.alloc(16).toString("base64") },
          { proof: Buffer.alloc(48).toString("base64") },
        ]) {
          const altered = yield* decode({ ...RECEIPT, ...change });
          expect(yield* outcome(journalId, key, altered), JSON.stringify(change)).toBe("InvalidReceipt");
        }
      }),
    ));

  it("cannot be replaced by a key slot, which the server also holds", () =>
    runTest(
      Effect.gen(function* () {
        const fake = { v: 1, nonce: RECOVERY_SLOT.nonce, proof: RECOVERY_SLOT.wrappedKey };
        expect(yield* outcome(journalId, yield* fixedKey, yield* decode(fake))).toBe("InvalidReceipt");
      }),
    ));
});
