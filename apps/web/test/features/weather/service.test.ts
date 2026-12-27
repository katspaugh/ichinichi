import { StoreFull, type StoreError } from "@ichinichi/contracts";
import type { Weather } from "@ichinichi/core";
import { runTest } from "@ichinichi/testing";
import type { Journal } from "@ichinichi/journal";
import { Deferred, Effect, SubscriptionRef, type Scope } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "vitest";
import { nextDay, support, today, yesterday } from "./support";

const p = (text: string) => `<div>${text}</div>`;
const rain: Weather = { icon: "🌧️", temperatureHigh: 9, temperatureLow: 3, unit: "C", city: "Berlin" };
const sunny: Weather = { icon: "☀️", temperatureHigh: 30, temperatureLow: 20, unit: "C", city: "Rome" };

/** Lets everything that is waiting for something else, but not for the clock, happen. */
const settle = TestClock.adjust("1 second").pipe(Effect.repeat({ times: 20 }));
const run = <A, E>(test: Effect.Effect<A, E, Scope.Scope>) =>
  runTest(test.pipe(Effect.provide(TestClock.layer())));

describe("weather and today's note", () => {
  it("stores today's weather with the first entry", () =>
    run(
      Effect.gen(function* () {
        const { journal, weather } = yield* support();
        yield* settle;
        expect(weather.now().weather).toEqual(rain);
        yield* journal.write(today, { blocks: [p("first entry")] }, null);
        yield* settle;
        expect(yield* journal.read(today)).toMatchObject({ blocks: [p("first entry")], weather: rain });
      }),
    ));

  it("adds it to a note that was there before", () =>
    run(
      Effect.gen(function* () {
        const { journal } = yield* support({
          before: (journal) => journal.write(today, { blocks: [p("early")] }, null),
        });
        yield* settle;
        expect(yield* journal.read(today)).toMatchObject({ blocks: [p("early")], weather: rain });
      }),
    ));

  it("does not make a note of a day without one, not even an empty one that is synced", () =>
    run(
      Effect.gen(function* () {
        const { journal, store } = yield* support();
        yield* settle;
        expect(yield* journal.read(today)).toBeNull();
        expect(yield* journal.days).toEqual([]);
        expect(yield* store.list).toEqual([]);
      }),
    ));

  it("does not bring back a note that was deleted", () =>
    run(
      Effect.gen(function* () {
        const { journal } = yield* support({
          before: (journal) =>
            Effect.flatMap(journal.write(today, { blocks: [p("gone")] }, null), (note) =>
              journal.write(today, { blocks: [] }, note),
            ),
        });
        yield* settle;
        expect(yield* journal.read(today)).toBeNull();
      }),
    ));

  it("leaves other days alone", () =>
    run(
      Effect.gen(function* () {
        const { journal } = yield* support();
        yield* settle;
        yield* journal.write(yesterday, { blocks: [p("backfilled")] }, null);
        yield* settle;
        expect(yield* journal.read(yesterday)).toMatchObject({ weather: null });
      }),
    ));

  it("saves it once: a note that has weather is not written again", () =>
    run(
      Effect.gen(function* () {
        const { journal, wake } = yield* support({
          before: (journal) => journal.write(today, { blocks: [p("hot")], weather: sunny }, null),
        });
        const before = yield* journal.read(today);
        yield* settle;
        yield* wake;
        yield* settle;
        expect(yield* journal.read(today)).toEqual(before);
      }),
    ));

  it("takes the new day's weather after midnight, and leaves yesterday's as it was", () =>
    run(
      Effect.gen(function* () {
        const { journal, day, asked, answers } = yield* support();
        yield* settle;
        yield* journal.write(today, { blocks: [p("one")] }, null);
        yield* settle;
        answers.forecast = sunny;
        yield* SubscriptionRef.set(day, nextDay);
        yield* settle;
        yield* journal.write(nextDay, { blocks: [p("two")] }, null);
        yield* settle;
        expect(asked.map((one) => one.day)).toEqual([today, nextDay]);
        expect((yield* journal.read(today))?.weather).toEqual(rain);
        expect((yield* journal.read(nextDay))?.weather).toEqual({ ...sunny, city: "Berlin" });
      }),
    ));
});

describe("text and weather", () => {
  it("keeps weather when only the text is saved, and clears it when asked to", () =>
    run(
      Effect.gen(function* () {
        const { journal } = yield* support({ settings: { dailynote_show_weather_v1: "false" } });
        const first = yield* journal.write(yesterday, { blocks: [p("Hot day")], weather: sunny }, null);
        const edited = yield* journal.write(yesterday, { blocks: [p("Hot day, edited")] }, first);
        expect(edited).toMatchObject({ blocks: [p("Hot day, edited")], weather: sunny });
        yield* journal.write(yesterday, { weather: null }, edited);
        expect((yield* journal.read(yesterday))?.weather).toBeNull();
      }),
    ));

  it("keeps weather when an editor that never saw it saves its text", () =>
    run(
      Effect.gen(function* () {
        const { journal } = yield* support();
        const seen = yield* journal.write(today, { blocks: [p("one")] }, null);
        yield* settle;
        yield* journal.write(today, { blocks: [p("one"), p("two")] }, seen);
        expect(yield* journal.read(today)).toMatchObject({
          blocks: [p("one"), p("two")],
          weather: rain,
        });
      }),
    ));

  it.each(["text", "weather"] as const)(
    "keeps both when they are saved at the same moment, %s first",
    (first) =>
      run(
        Effect.gen(function* () {
          const { journal, meet, answers } = yield* support({ offline: true });
          const base = yield* journal.write(today, { blocks: [p("one")] }, null);
          yield* settle;
          answers.forecast = rain;
          const edit = journal.write(today, { blocks: [p("one, edited")] }, base);
          expect(yield* meet(first, edit, settle)).toEqual({ staleWrites: 1 });
          expect(yield* journal.read(today)).toMatchObject({
            blocks: [p("one, edited")],
            weather: rain,
          });
        }),
      ),
  );

  it.each(["text", "weather"] as const)(
    "keeps a deletion that happens while the weather is saved, %s first",
    (first) =>
      run(
        Effect.gen(function* () {
          const { journal, meet, answers } = yield* support({ offline: true });
          const base = yield* journal.write(today, { blocks: [p("one")] }, null);
          yield* settle;
          answers.forecast = rain;
          const deletion = journal.write(today, { blocks: [] }, base);
          expect(yield* meet(first, deletion, settle)).toEqual({ staleWrites: 1 });
          expect(yield* journal.read(today)).toBeNull();
          expect(yield* journal.removed(today)).toEqual([p("one")]);
        }),
      ),
  );

  it.each([
    ["with its weather", { blocks: [], weather: null }],
    ["by clearing its text", { blocks: [] }],
  ])("gives a note that is deleted %s and written anew its weather again", (_, deletion) =>
    run(
      Effect.gen(function* () {
        const { journal } = yield* support();
        yield* journal.write(today, { blocks: [p("one")] }, null);
        yield* settle;
        yield* journal.write(today, deletion, yield* journal.read(today));
        yield* settle;
        expect(yield* journal.read(today)).toBeNull();
        yield* journal.write(today, { blocks: [p("two")] }, null);
        yield* settle;
        expect(yield* journal.read(today)).toMatchObject({ blocks: [p("two")], weather: rain });
      }),
    ),
  );
});

describe("trouble", () => {
  it("offline: asks again later and then saves, without a word to the user", () =>
    run(
      Effect.gen(function* () {
        const { journal, answers, asked, problems } = yield* support({ offline: true });
        yield* journal.write(today, { blocks: [p("on a plane")] }, null);
        yield* settle;
        expect(yield* journal.read(today)).toMatchObject({ blocks: [p("on a plane")], weather: null });
        answers.forecast = rain;
        yield* TestClock.adjust("31 seconds");
        yield* settle;
        expect(asked.length).toBe(2);
        expect((yield* journal.read(today))?.weather).toEqual(rain);
        expect(problems).toEqual([]);
      }),
    ));

  it("a full device: stores the weather once there is room", () =>
    run(
      Effect.gen(function* () {
        const trouble: { error: StoreError | null } = { error: null };
        const { journal } = yield* support({
          trouble,
          before: (journal) =>
            Effect.tap(journal.write(today, { blocks: [p("x")] }, null), () =>
              Effect.sync(() => (trouble.error = new StoreFull())),
            ),
        });
        yield* settle;
        expect((yield* journal.read(today))?.weather).toBeNull();
        trouble.error = null;
        yield* TestClock.adjust("61 seconds");
        yield* settle;
        expect((yield* journal.read(today))?.weather).toEqual(rain);
      }),
    ));
});

describe("a unit or place chosen offline", () => {
  it("still changes today's note after the app was closed", () =>
    run(
      Effect.gen(function* () {
        const before = (journal: Journal["Service"]) =>
          journal.write(today, { blocks: [p("cold")], weather: rain }, null);
        const first = yield* support({ offline: true, before });
        yield* first.weather.send({ _tag: "UnitChosen", unit: "F" });
        yield* settle;
        const second = yield* support({ before, settings: first.settings });
        yield* settle;
        expect((yield* second.journal.read(today))?.weather).toEqual({ ...rain, unit: "F" });
        // Done. Another start does not replace it again.
        const third = yield* support({ before, settings: second.settings });
        yield* settle;
        expect((yield* third.journal.read(today))?.weather).toEqual(rain);
      }),
    ));
});

describe("location", () => {
  it("that the old app stored exactly is rounded there, too", () =>
    run(
      Effect.gen(function* () {
        const { settings } = yield* support({
          settings: {
            dailynote_location_kind_v1: "precise",
            dailynote_location_lat_v1: "37.98381",
            dailynote_location_lon_v1: "23.727539",
            dailynote_location_v1: "Athens",
          },
        });
        expect(settings).toMatchObject({
          dailynote_location_lat_v1: "38",
          dailynote_location_lon_v1: "23.7",
          dailynote_location_v1: "Athens",
        });
      }),
    ));

  it("is not sent on when weather is switched off while its name is looked up", () =>
    run(
      Effect.gen(function* () {
        const nameAfter = yield* Deferred.make<void>();
        const { weather, asked, named } = yield* support({
          nameAfter,
          position: { latitude: 37.98381, longitude: 23.727539 },
        });
        yield* settle;
        yield* weather.send({ _tag: "PlaceAsked" });
        yield* settle;
        expect(named.length).toBe(1);
        yield* weather.send({ _tag: "Switched", isOn: false });
        yield* settle;
        yield* Deferred.succeed(nameAfter, undefined);
        yield* settle;
        expect(asked.length).toBe(1);
      }),
    ));

  it("is not asked for, and no name is looked up, until the user wants it", () =>
    run(
      Effect.gen(function* () {
        const { asked, located, named } = yield* support();
        yield* settle;
        expect(located()).toBe(0);
        expect(named).toEqual([]);
        expect(asked).toMatchObject([{ position: { lat: 52.5, lon: 13.4 }, unit: "C" }]);
      }),
    ));

  it("is used rounded, stored rounded, and replaces the guess in today's note", () =>
    run(
      Effect.gen(function* () {
        const { journal, weather, asked, named, settings } = yield* support({
          position: { latitude: 37.983810, longitude: 23.727539 },
          name: { city: "Athens", countryCode: "GR" },
        });
        yield* journal.write(today, { blocks: [p("yassou")] }, null);
        yield* settle;
        yield* weather.send({ _tag: "PlaceAsked" });
        yield* settle;
        const athens = { lat: 38, lon: 23.7 };
        expect([asked.at(-1)?.position, ...named]).toEqual([athens, athens]);
        // Comes before Berlin in the alphabet, which is how a merge without a common past chooses.
        expect((yield* journal.read(today))?.weather).toEqual({ ...rain, city: "Athens" });
        expect(settings).toMatchObject({
          dailynote_location_v1: "Athens",
          dailynote_location_kind_v1: "precise",
        });
        expect(JSON.stringify([settings, asked, named, weather.now()])).not.toMatch(/37\.98|23\.72/);
      }),
    ));

  it("tells the unit by the country, and keeps the known city if its name cannot be looked up", () =>
    run(
      Effect.gen(function* () {
        const shared = {
          dailynote_location_kind_v1: "precise",
          dailynote_location_lat_v1: "40.7128",
          dailynote_location_lon_v1: "-74.0060",
          dailynote_location_v1: "New York",
        };
        const abroad = yield* support({ settings: shared, name: { city: "New York", countryCode: "US" } });
        yield* settle;
        expect(abroad.asked).toMatchObject([{ unit: "F", position: { lat: 40.7, lon: -74 } }]);
        const unnamed = yield* support({ settings: shared, name: { city: "", countryCode: null } });
        yield* settle;
        expect(unnamed.weather.now().weather?.city).toBe("New York");
      }),
    ));

  it("changes nothing when it is refused", () =>
    run(
      Effect.gen(function* () {
        const { weather, asked } = yield* support({ position: null });
        yield* settle;
        yield* weather.send({ _tag: "PlaceAsked" });
        yield* settle;
        expect(weather.now()).toMatchObject({ locating: "Refused", shared: null, weather: rain });
        expect(asked.length).toBe(1);
      }),
    ));
});

it("asks for nothing while weather is off", () =>
  run(
    Effect.gen(function* () {
      const { journal, asked, weather } = yield* support({
        settings: { dailynote_show_weather_v1: "false" },
      });
      yield* journal.write(today, { blocks: [p("quiet")] }, null);
      yield* settle;
      expect(asked).toEqual([]);
      expect((yield* journal.read(today))?.weather).toBeNull();
      yield* weather.send({ _tag: "Switched", isOn: true });
      yield* settle;
      expect((yield* journal.read(today))?.weather).toEqual(rain);
    }),
  ));
