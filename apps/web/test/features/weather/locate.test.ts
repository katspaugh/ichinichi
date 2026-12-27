import { runTest } from "@ichinichi/testing";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { expect, it } from "vitest";
import { locate, NotShared } from "../../../src/features/weather/locate";

const browser = (answer: Geolocation["getCurrentPosition"]) => ({ getCurrentPosition: answer });
const at = (latitude: number, longitude: number) =>
  browser((found) => found({ coords: { latitude, longitude } } as GeolocationPosition));

it("gives a rounded position and never the exact one", async () => {
  expect(await runTest(locate(at(52.516275, 13.377704)))).toEqual({ lat: 52.5, lon: 13.4 });
});

it.each([
  ["the user refuses", browser((_, refuse) => refuse?.({ code: 1 } as GeolocationPositionError))],
  ["the browser cannot do it", undefined],
  ["the browser throws", browser(() => { throw new Error("not here"); })],
  ["the position is none", at(Number.NaN, 0)],
])("is not shared when %s", async (_, geolocation) => {
  expect(await runTest(Effect.flip(locate(geolocation)))).toBeInstanceOf(NotShared);
});

it("gives up on a question that is never answered: the browser's own limit starts after it", () =>
  runTest(
    Effect.gen(function* () {
      const asking = yield* Effect.forkChild(Effect.flip(locate(browser(() => undefined))));
      yield* TestClock.adjust("2 minutes");
      expect(yield* Fiber.join(asking)).toBeInstanceOf(NotShared);
    }).pipe(Effect.provide(TestClock.layer())),
  ));
