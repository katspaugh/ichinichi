// @vitest-environment jsdom
import { StoreFull } from "@ichinichi/contracts";
import { dayFromDate, type Day } from "@ichinichi/core";
import { runTest } from "@ichinichi/testing";
import { Context, Effect, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";
import { expect, it } from "vitest";
import { layer, Page } from "../../../src/features/account/page";
import { Editors } from "../../../src/features/editor";

const pageWith = (storeAll: Effect.Effect<ReadonlyArray<Day>>) =>
  Layer.build(
    Layer.provide(
      layer(null),
      Layer.succeed(
        Editors,
        Editors.of({
          storeAll,
          open: () => { throw new StoreFull(); },
          addImages: () => undefined,
          watchImage: () => () => undefined,
        }),
      ),
    ),
  ).pipe(Effect.map((context) => Context.get(context, Page)));

it("knows whether all text is stored", () =>
  runTest(
    Effect.gen(function* () {
      expect(yield* (yield* pageWith(Effect.succeed([]))).settled).toBe(true);
      const unstored = [dayFromDate(new Date())];
      expect(yield* (yield* pageWith(Effect.succeed(unstored))).settled).toBe(false);
    }),
  ));

it("does not wait for ever for a storage that never answers", () =>
  runTest(
    Effect.gen(function* () {
      const { settled } = yield* pageWith(Effect.never);
      const waiting = yield* Effect.forkChild(settled, { startImmediately: true });
      yield* TestClock.adjust("3 seconds");
      expect(yield* Fiber.join(waiting)).toBe(false);
    }).pipe(Effect.provide(TestClock.layer())),
  ));
