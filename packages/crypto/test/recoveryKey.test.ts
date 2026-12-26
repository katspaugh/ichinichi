import { JournalId } from "@ichinichi/contracts";
import { runTest } from "@ichinichi/testing";
import { Effect, Redacted } from "effect";
import { describe, expect, it } from "vitest";
import { confirmRecoveryKey, createRecoveryKey, parseRecoveryKey } from "../src/index";
import { RECOVERY_KEY } from "./vectors";

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

const parses = (typed: string) =>
  parseRecoveryKey(typed).pipe(
    Effect.match({
      onFailure: (error) => error._tag,
      onSuccess: (key): string => Redacted.value(key),
    }),
  );

const replaceAt = (text: string, index: number, char: string) =>
  text.slice(0, index) + char + text.slice(index + 1);

describe("recovery key", () => {
  it("is nine groups of four and different every time", () =>
    runTest(
      Effect.gen(function* () {
        const keys = yield* Effect.replicateEffect(createRecoveryKey, 50);
        for (const key of keys) {
          expect(Redacted.value(key)).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){8}[0-9A-HJKMNP-TV-Z]{4}$/);
          expect(yield* parses(Redacted.value(key))).toBe(Redacted.value(key));
        }
        expect(new Set(keys.map(Redacted.value)).size).toBe(50);
      }),
    ));

  it("accepts the keys users have already saved", () =>
    runTest(Effect.map(parses(RECOVERY_KEY), (key) => expect(key).toBe(RECOVERY_KEY))));

  it("rejects every single-character typo", () =>
    runTest(
      Effect.gen(function* () {
        for (const shown of [RECOVERY_KEY, Redacted.value(yield* createRecoveryKey)]) {
          const accepted: string[] = [];
          for (let index = 0; index < shown.length; index++) {
            if (shown[index] === "-") continue;
            for (const char of `${ALPHABET}U!`) {
              if (char === shown[index]) continue;
              const typed = replaceAt(shown, index, char);
              if ((yield* parses(typed)) !== "InvalidRecoveryKey") accepted.push(typed);
            }
          }
          expect(accepted).toEqual([]);
        }
      }),
    ));

  it("rejects letters that only become valid in upper case", () =>
    runTest(
      Effect.gen(function* () {
        expect(RECOVERY_KEY).toContain("S");
        // U+017F becomes S, and the ligature U+FB06 becomes ST.
        for (const typed of [
          RECOVERY_KEY.replace("S", "\u017f"),
          Redacted.value(yield* keyWithST).replace("ST", "\ufb06"),
        ]) {
          expect(yield* parses(typed), typed).toBe("InvalidRecoveryKey");
        }
      }),
    ));

  it("rejects a missing, extra or partial key", () =>
    runTest(
      Effect.gen(function* () {
        for (const typed of [
          "",
          RECOVERY_KEY.slice(0, 4),
          RECOVERY_KEY.slice(0, -1),
          RECOVERY_KEY.slice(1),
          `${RECOVERY_KEY}0`,
          `0${RECOVERY_KEY}`,
        ]) {
          expect(yield* parses(typed), typed).toBe("InvalidRecoveryKey");
        }
      }),
    ));

  it("accepts lower case, other spacing, and letters mistaken for digits", () =>
    runTest(
      Effect.gen(function* () {
        // Contains several 0 and 1.
        const shown = yield* withDigits;
        const plain = shown.replaceAll("-", "");
        for (const typed of [
          shown.toLowerCase(),
          plain,
          `  ${shown.replaceAll("-", " ")}\n`,
          shown.replaceAll("-", "\u2013"),
          shown.replaceAll("0", "O").replaceAll("1", "I"),
          shown.replaceAll("0", "o").replaceAll("1", "l"),
          shown.replaceAll("1", "L").replaceAll("0", "O").toLowerCase(),
        ]) {
          expect(yield* parses(typed), typed).toBe(shown);
        }
      }),
    ));
});

const keyWithST = Effect.repeat(createRecoveryKey, {
  until: (key) => Redacted.value(key).includes("ST"),
});

const withDigits = Effect.gen(function* () {
  for (;;) {
    const key = Redacted.value(yield* createRecoveryKey);
    if (key.includes("0") && key.includes("1")) return key;
  }
});

describe("confirmRecoveryKey", () => {
  const journalId = JournalId.make("journal-1");

  const confirm = (typed: string) =>
    Effect.flatMap(parseRecoveryKey(RECOVERY_KEY), (shown) =>
      confirmRecoveryKey(journalId, shown, typed),
    ).pipe(
      Effect.match({ onFailure: (error) => error._tag, onSuccess: (permit) => permit.journalId }),
    );

  it("gives a permit for the journal when the whole key is typed back", () =>
    runTest(
      Effect.gen(function* () {
        expect(yield* confirm(RECOVERY_KEY)).toBe(journalId);
        expect(yield* confirm(RECOVERY_KEY.toLowerCase().replaceAll("-", " "))).toBe(journalId);
      }),
    ));

  it("gives none for a wrong or partial key", () =>
    runTest(
      Effect.gen(function* () {
        const another = Redacted.value(yield* createRecoveryKey);
        for (const typed of [
          "",
          "-",
          another,
          RECOVERY_KEY.slice(0, 4),
          RECOVERY_KEY.slice(0, -5),
          RECOVERY_KEY.slice(-4),
          replaceAt(RECOVERY_KEY, 0, "D"),
          RECOVERY_KEY.replace("S", "\u017f"),
          "<redacted:RecoveryKey>",
        ]) {
          expect(yield* confirm(typed), typed).toBe("RecoveryKeyMismatch");
        }
      }),
    ));
});
