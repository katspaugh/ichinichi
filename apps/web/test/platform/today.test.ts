import { Effect, SubscriptionRef } from "effect";
import { runTest } from "@ichinichi/testing";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Today, untilNextCheck } from "../../src/platform/today";

beforeEach(() => void vi.useFakeTimers({ now: new Date(2026, 11, 26, 23, 59, 58) }));
afterEach(() => void vi.useRealTimers());

it("moves to the next day at midnight", () =>
  runTest(
    Effect.gen(function* () {
      const today = yield* Today;
      expect(yield* SubscriptionRef.get(today.day)).toBe("26-12-2026");
      yield* Effect.promise(() => vi.advanceTimersByTimeAsync(3_000));
      expect(yield* SubscriptionRef.get(today.day)).toBe("27-12-2026");
    }).pipe(Effect.provide(Today.layer)),
  ));

it("checks at midnight, and every second in case the device slept or its clock was changed", () => {
  expect(untilNextCheck(new Date(2026, 11, 26, 12, 0))).toBe(1_000);
  expect(untilNextCheck(new Date(2026, 11, 26, 23, 59, 59, 500))).toBe(500);
});
