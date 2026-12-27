import { describe, expect, it } from "vitest";
import { round } from "../../../src/features/weather/place";
import { settingsFrom, storedPlace } from "../../../src/features/weather/settings";

const reading = (stored: Record<string, string>) => (key: string) => stored[key] ?? null;

describe("stored weather settings", () => {
  it("are on, automatic and without a shared position at first", () => {
    expect(settingsFrom(reading({}))).toEqual({ isOn: true, unit: "auto", shared: null, replaces: false });
  });

  it("are read under the names the old app uses", () => {
    expect(
      settingsFrom(
        reading({
          dailynote_show_weather_v1: "false",
          dailynote_temp_unit_v1: "F",
          dailynote_location_v1: "Lisbon",
          dailynote_location_kind_v1: "precise",
          dailynote_location_lat_v1: "38.7223",
          dailynote_location_lon_v1: "-9.1393",
        }),
      ),
    ).toEqual({
      isOn: false,
      unit: "F",
      shared: { position: { lat: 38.7, lon: -9.1 }, city: "Lisbon" },
      replaces: false,
    });
  });

  it("fall back when they are not understood", () => {
    const odd = reading({ dailynote_show_weather_v1: "garbage", dailynote_temp_unit_v1: "kelvin" });
    expect(settingsFrom(odd)).toEqual({ isOn: true, unit: "auto", shared: null, replaces: false });
  });

  it.each([
    ["only a guess", { dailynote_location_kind_v1: "approx" }],
    ["not a number", { dailynote_location_lat_v1: "abc" }],
    ["empty", { dailynote_location_lat_v1: "" }],
    ["outside the world", { dailynote_location_lon_v1: "181" }],
  ])("ignore a position that is %s", (_, change) => {
    const stored = {
      dailynote_location_kind_v1: "precise",
      dailynote_location_lat_v1: "38.7",
      dailynote_location_lon_v1: "-9.1",
    };
    expect(settingsFrom(reading(stored)).shared).not.toBeNull();
    expect(settingsFrom(reading({ ...stored, ...change })).shared).toBeNull();
  });

  it("come back as they were stored", () => {
    const shared = { position: round({ latitude: 38.7223, longitude: -9.1393 }), city: "Lisbon" };
    const entries = Object.fromEntries(storedPlace(shared).map(({ key, value }) => [key, value ?? ""]));
    expect(settingsFrom(reading(entries)).shared).toEqual(shared);
    expect(JSON.stringify(entries)).not.toContain("38.72");
  });
});
