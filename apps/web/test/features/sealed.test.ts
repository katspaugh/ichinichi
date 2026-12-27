// @vitest-environment jsdom
import { JournalCrypto, JournalId } from "@ichinichi/contracts";
import { createJournalKey, layer as cryptoLayer } from "@ichinichi/crypto";
import { runTest } from "@ichinichi/testing";
import { Effect, Schema } from "effect";
import { beforeEach, expect, it } from "vitest";
import { sealedSetting } from "../../src/features/habits/sealed";

const Names = Schema.Array(Schema.String);
const setting = (name: string) => sealedSetting(name, Names);
const kept = () => JSON.stringify({ ...localStorage });

/** Runs with a journal of its own, as on a device where nobody has signed in. */
const withJournal = <A, E>(effect: Effect.Effect<A, E, JournalCrypto>) =>
  Effect.flatMap(createJournalKey, (key) =>
    Effect.provide(effect, cryptoLayer(JournalId.make("j"), key)),
  );

beforeEach(() => localStorage.clear());

it("gives back what was stored, and nothing before that", () =>
  runTest(
    withJournal(
      Effect.gen(function* () {
        expect(yield* (yield* setting("habits")).read).toBeNull();
        yield* (yield* setting("habits")).write(["run"]);
        expect(yield* (yield* setting("habits")).read).toEqual(["run"]);
        expect(yield* (yield* setting("other")).read).toBeNull();
      }),
    ),
  ));

it("shows neither the value nor its name to someone who reads the device", () =>
  runTest(
    withJournal(
      Effect.gen(function* () {
        yield* (yield* setting("habits")).write(["meditation"]);
        expect(kept()).toMatch(/ciphertext/);
        expect(kept()).not.toMatch(/meditation|habits/);
      }),
    ),
  ));

it("keeps the values of two journals on one device apart", () =>
  runTest(
    Effect.gen(function* () {
      yield* withJournal(Effect.flatMap(setting("habits"), (one) => one.write(["run"])));
      yield* withJournal(
        Effect.gen(function* () {
          const other = yield* setting("habits");
          expect(yield* other.read).toBeNull();
          yield* other.write(["read"]);
        }),
      );
      expect(localStorage).toHaveLength(2);
    }),
  ));

it("fails when what is stored is damaged or of another kind, and keeps it", () =>
  runTest(
    withJournal(
      Effect.gen(function* () {
        const one = yield* setting("habits");
        yield* one.write(["run"]);
        const text = localStorage.getItem(one.key) ?? "";
        localStorage.setItem(one.key, "{not json");
        expect((yield* Effect.flip(one.read))._tag).toBe("StoreDamaged");
        const damaged = text.replace(/"ciphertext":"..../, '"ciphertext":"AAAA');
        localStorage.setItem(one.key, damaged);
        expect((yield* Effect.flip(one.read))._tag).toBe("Tampered");
        expect(localStorage.getItem(one.key)).toBe(damaged);
        localStorage.setItem(one.key, text);
        const number = yield* sealedSetting("habits", Schema.Finite);
        expect((yield* Effect.flip(number.read))._tag).toBe("StoreDamaged");
        expect(yield* one.read).toEqual(["run"]);
      }),
    ),
  ));
