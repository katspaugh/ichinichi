import { parseDay, type Day, type Note, type Weather } from "@ichinichi/core";
import { describe, expect, it } from "vitest";
import {
  labelFor,
  machine,
  placeLabel,
  shownUnit,
  startFrom,
  weatherOn,
  type WeatherEvent,
  type WeatherState,
} from "../../../src/features/weather/machine";
import { round } from "../../../src/features/weather/place";

const [yesterday, today, tomorrow] = ["26-12-2026", "27-12-2026", "28-12-2026"].map(
  (text) => parseDay(text) as Day,
);
const rain: Weather = { icon: "🌧️", temperatureHigh: 9, temperatureLow: 3, unit: "C", city: "Berlin" };
const sun: Weather = { icon: "☀️", temperatureHigh: 20, temperatureLow: 12, unit: "C", city: "Rome" };
const rome = round({ latitude: 41.9, longitude: 12.5 });
const noSettings = () => null;
const inBerlin = { zone: "Europe/Berlin", language: "en-US", today };
const nowhere = { zone: "Etc/UTC", language: "en", today };

const begin = (read: (key: string) => string | null = noSettings, device = inBerlin) =>
  machine(startFrom(read, device));
const { initial, transition } = begin();

/** Sends events one after another. Gives the last state and the commands of the last event. */
const after = (start: WeatherState, ...events: WeatherEvent[]) =>
  events.reduce(
    ({ state }, event) => {
      const [next, commands = []] = transition(state, event);
      return { state: next, commands };
    },
    { state: start, commands: [] as NonNullable<ReturnType<typeof transition>[1]> },
  );
const answer = (state: WeatherState, weather = rain): WeatherEvent => ({
  _tag: "Answered",
  request: state.request,
  weather,
});
const known = after(initial[0], answer(initial[0])).state;
const saved = after(known, { _tag: "Saved", request: known.request }).state;
const tags = (commands: ReadonlyArray<{ readonly _tag: string }>) => commands.map(({ _tag }) => _tag);

describe("asking for the weather", () => {
  it("starts at once, for the city of the time zone, without asking where the user is", () => {
    expect(initial[1]).toEqual([
      {
        _tag: "Ask",
        key: "ask",
        request: 1,
        day: today,
        position: { lat: 52.5, lon: 13.4 },
        city: "Berlin",
        isGuess: true,
        unit: "auto",
      },
    ]);
  });

  it("does not happen when weather is off, or nobody knows where the user is", () => {
    expect(begin((key) => (key === "dailynote_show_weather_v1" ? "false" : null)).initial[1]).toEqual([]);
    expect(begin(noSettings, nowhere).initial[1]).toEqual([]);
  });

  it("is tried again later, each time after a longer wait, up to half an hour", () => {
    let state = initial[0];
    const waits: number[] = [];
    for (let i = 0; i < 9; i++) {
      const failed = after(state, { _tag: "AskFailed", request: state.request });
      waits.push(...failed.commands.flatMap((one) => (one._tag === "AskLater" ? [one.seconds] : [])));
      const again = after(failed.state, { _tag: "AskDue" });
      expect(tags(again.commands)).toEqual(["Ask"]);
      state = again.state;
    }
    expect(waits).toEqual([30, 60, 120, 240, 480, 960, 1800, 1800, 1800]);
  });

  it("is tried again when the page is seen again, but not twice at once", () => {
    const failed = after(initial[0], { _tag: "AskFailed", request: 1 }).state;
    const woken = after(failed, { _tag: "Woke" });
    expect(tags(woken.commands)).toEqual(["Ask"]);
    expect(after(woken.state, { _tag: "Woke" }).commands).toEqual([]);
    expect(after(woken.state, { _tag: "AskDue" }).commands).toEqual([]);
  });

  it("ignores an answer that is too late", () => {
    const next = after(initial[0], { _tag: "DayPassed", today: tomorrow }).state;
    expect(after(next, answer(initial[0])).state).toBe(next);
    expect(after(next, { _tag: "AskFailed", request: 1 }).state).toBe(next);
  });
});

describe("a day's weather", () => {
  it("is offered to the note as soon as it is known", () => {
    expect(after(initial[0], answer(initial[0])).commands).toEqual([
      { _tag: "Save", request: 1, day: today, weather: rain, replaces: false },
    ]);
  });

  it("is offered again when today's note changes, until the note has it", () => {
    expect(tags(after(known, { _tag: "NoteChanged", day: today }).commands)).toEqual(["Save"]);
    expect(after(known, { _tag: "NoteChanged", day: yesterday }).commands).toEqual([]);
    // It may have been deleted and written anew. The service looks before it writes.
    expect(tags(after(saved, { _tag: "NoteChanged", day: today }).commands)).toEqual(["Save"]);
  });

  it("is offered again when the page wakes up, because it may have missed a change", () => {
    expect(tags(after(known, { _tag: "Woke" }).commands)).toEqual(["Save"]);
    expect(after(saved, { _tag: "Woke" }).commands).toEqual([]);
  });

  it("is offered again a minute after it could not be stored", () => {
    expect(after(known, { _tag: "SaveFailed", request: known.request }).commands).toEqual([
      { _tag: "SaveLater", key: "save", seconds: 60 },
    ]);
    expect(tags(after(known, { _tag: "SaveDue" }).commands)).toEqual(["Save"]);
  });

  it("does not move to the next day at midnight", () => {
    const next = after(saved, { _tag: "DayPassed", today: tomorrow });
    expect(next.state).toMatchObject({ today: tomorrow, weather: null, isSaved: false });
    expect(next.commands).toMatchObject([{ _tag: "Ask", day: tomorrow }]);
    // Yesterday's save ends after midnight.
    expect(after(next.state, { _tag: "Saved", request: saved.request }).state).toBe(next.state);
    expect(after(saved, { _tag: "DayPassed", today }).commands).toEqual([]);
  });
});

describe("settings", () => {
  it("switch weather off: nothing is asked, saved or shown", () => {
    const off = after(known, { _tag: "Switched", isOn: false });
    expect(off.commands).toEqual([
      { _tag: "Store", key: "dailynote_show_weather_v1", value: "false" },
      // Takes the place of a request that is under way.
      { _tag: "StopAsking", key: "ask" },
    ]);
    expect(off.state).toMatchObject({ isOn: false, weather: null });
    for (const event of [
      answer(known),
      { _tag: "AskDue" },
      { _tag: "Woke" },
      { _tag: "NoteChanged", day: today },
      { _tag: "PlaceAsked" },
    ] satisfies WeatherEvent[]) {
      expect(after(off.state, event).commands).toEqual([]);
    }
    expect(after(off.state, { _tag: "DayPassed", today: tomorrow }).commands).toEqual([]);
  });

  it("switch it on again: the weather is asked for", () => {
    const on = after(known, { _tag: "Switched", isOn: false }, { _tag: "Switched", isOn: true });
    expect(tags(on.commands)).toEqual(["Store", "Ask"]);
  });

  it("change the unit: today's note gets the weather once more", () => {
    const asked = after(saved, { _tag: "UnitChosen", unit: "F" });
    expect(asked.commands).toMatchObject([
      { _tag: "Store", key: "dailynote_temp_unit_v1", value: "F" },
      { _tag: "Store", key: "dailynote_weather_replace_v1", value: "1" },
      { _tag: "Ask", unit: "F" },
    ]);
    // What is known stays on screen meanwhile.
    expect(asked.state.weather).toEqual(rain);
    const warm: Weather = { ...rain, unit: "F", temperatureHigh: 48, temperatureLow: 37 };
    const answered = after(asked.state, answer(asked.state, warm));
    expect(answered.commands).toMatchObject([{ _tag: "Save", weather: warm, replaces: true }]);
    const done = after(answered.state, { _tag: "Saved", request: answered.state.request });
    expect(done.state).toMatchObject({ isSaved: true, replaces: false });
    expect(done.commands).toEqual([
      { _tag: "Store", key: "dailynote_weather_replace_v1", value: null },
    ]);
  });

  it("do nothing when the unit is the one in use", () => {
    const chosen = after(saved, { _tag: "UnitChosen", unit: "C" });
    expect(tags(chosen.commands)).toEqual(["Store"]);
    expect(after(chosen.state, { _tag: "UnitChosen", unit: "C" }).commands).toEqual([]);
  });

  it("still give a new note the known weather while the changed unit is asked for", () => {
    const asked = after(known, { _tag: "UnitChosen", unit: "F" }).state;
    expect(after(asked, { _tag: "NoteChanged", day: today }).commands).toMatchObject([
      { _tag: "Save", weather: rain, replaces: false },
    ]);
  });
});

describe("the user's own location", () => {
  const asked = after(saved, { _tag: "PlaceAsked" });
  const located = after(asked.state, { _tag: "Located", position: rome });

  it("is asked for only when the user wants it, and once at a time", () => {
    expect(tags(initial[1] ?? [])).not.toContain("Locate");
    expect(asked.commands).toEqual([{ _tag: "Locate" }]);
    expect(after(asked.state, { _tag: "PlaceAsked" }).commands).toEqual([]);
  });

  it("is stored, and today's note gets the weather there", () => {
    expect(located.commands).toMatchObject([
      { _tag: "Store", key: "dailynote_location_kind_v1", value: "precise" },
      { _tag: "Store", key: "dailynote_location_lat_v1", value: "41.9" },
      { _tag: "Store", key: "dailynote_location_lon_v1", value: "12.5" },
      { _tag: "Store", key: "dailynote_location_v1", value: null },
      { _tag: "Store", key: "dailynote_weather_replace_v1", value: "1" },
      { _tag: "Ask", position: rome, city: "", isGuess: false },
    ]);
    const answered = after(located.state, answer(located.state, sun));
    expect(answered.commands).toMatchObject([
      { _tag: "Store", key: "dailynote_location_v1", value: "Rome" },
      { _tag: "Save", weather: sun, replaces: true },
    ]);
    expect(answered.state).toMatchObject({ locating: "Idle", shared: { city: "Rome" } });
  });

  it("keeps what was there when the user or the browser refuses", () => {
    const refused = after(asked.state, { _tag: "PlaceRefused" });
    expect(refused.commands).toEqual([]);
    expect(refused.state).toEqual({ ...saved, locating: "Refused" });
    expect(tags(after(refused.state, { _tag: "PlaceAsked" }).commands)).toEqual(["Locate"]);
  });

  it("is not used when weather was switched off meanwhile", () => {
    const off = after(asked.state, { _tag: "Switched", isOn: false }).state;
    expect(after(off, { _tag: "Located", position: rome }).commands).toEqual([]);
    expect(off.locating).toBe("Idle");
  });
});

describe("what is shown", () => {
  const note = (weather: Weather | null) =>
    ({ day: today, version: {}, blocks: ["<div>x</div>"], weather, updatedAt: "" }) satisfies Note;

  it("is the note's weather, or today's until the note has some", () => {
    expect(weatherOn(known, today, null)).toEqual(rain);
    expect(weatherOn(known, today, note(null))).toEqual(rain);
    expect(weatherOn(known, today, note(sun))).toEqual(sun);
    expect(weatherOn(known, yesterday, note(sun))).toEqual(sun);
    expect(weatherOn(known, yesterday, note(null))).toBeNull();
    expect(weatherOn({ ...known, isOn: false }, yesterday, note(sun))).toBeNull();
  });

  it("reads like in the old app", () => {
    expect(labelFor(rain)).toBe("Berlin, 3–9°C 🌧️");
    expect(labelFor({ ...rain, city: "" })).toBe("3–9°C 🌧️");
  });

  it("names the place in the settings", () => {
    expect(placeLabel(known)).toBe("Berlin, Germany");
    expect(placeLabel(begin(noSettings, nowhere).initial[0])).toBe("Location unavailable");
    expect(placeLabel({ ...known, shared: { position: rome, city: "Rome" } })).toBe("Rome");
    expect(placeLabel({ ...known, shared: { position: rome, city: "" } })).toBe("Your location");
  });

  it("marks the unit in use", () => {
    expect(shownUnit(initial[0])).toBe("C");
    expect(shownUnit({ ...known, weather: { ...rain, unit: "F" } })).toBe("F");
    expect(shownUnit({ ...known, unit: "F" })).toBe("F");
  });
});
