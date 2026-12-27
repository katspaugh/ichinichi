import { describe, expect, it } from "vitest";
import { cityOf, labelOf, round, unitFor } from "../../../src/features/weather/place";

describe("a position", () => {
  it("is rounded to a tenth of a degree, about ten kilometres", () => {
    expect(round({ latitude: 52.516275, longitude: 13.377704 })).toEqual({ lat: 52.5, lon: 13.4 });
    expect(round({ latitude: -33.8567, longitude: -70.6483 })).toEqual({ lat: -33.9, lon: -70.6 });
  });

  it("has no negative zero, which would look odd in an address", () => {
    const { lat, lon } = round({ latitude: -0.01, longitude: -0.04 });
    expect([Object.is(lat, 0), Object.is(lon, 0)]).toEqual([true, true]);
  });
});

describe("the city of a time zone", () => {
  const named = (zone: string, language = "en") => {
    const city = cityOf(zone, language);
    return city && labelOf(city);
  };

  it("is known for common zones", () => {
    expect(named("Europe/Paris")).toBe("Paris, France");
    expect(named("America/New_York")).toBe("New York, United States");
    expect(named("Atlantic/Madeira")).toBe("Funchal, Portugal");
    expect(cityOf("Europe/Paris", "en")?.position).toEqual({ lat: 48.9, lon: 2.4 });
  });

  it("is a neighbour's for zones without a city of their own", () => {
    expect(named("America/Detroit")).toBe("New York, United States");
    expect(named("Australia/Adelaide")).toBe("Sydney, Australia");
    expect(named("Europe/Kyiv")).toBe("Kyiv, Ukraine");
  });

  it("falls back to the region of the language, else is not known", () => {
    expect(named("Etc/UTC", "de-DE")).toBe("Berlin, Germany");
    expect(named("Etc/UTC", "en")).toBeNull();
    expect(named("Etc/UTC", "not a language!")).toBeNull();
    // Names that every object has.
    expect(named("constructor", "en")).toBeNull();
  });
});

describe("the temperature unit", () => {
  const anywhere = { zone: "Etc/UTC", language: "en" };

  it("is the chosen one, wherever that is", () => {
    expect(unitFor("C", { ...anywhere, countryCode: "US" })).toBe("C");
    expect(unitFor("F", { ...anywhere, countryCode: "GB" })).toBe("F");
  });

  it("follows the country, if that is known", () => {
    expect(unitFor("auto", { ...anywhere, countryCode: "US" })).toBe("F");
    expect(unitFor("auto", { zone: "America/New_York", language: "en-US", countryCode: "DE" })).toBe("C");
  });

  it.each([
    ["America/New_York", "F"],
    ["America/Los_Angeles", "F"],
    ["America/Detroit", "F"],
    ["Pacific/Honolulu", "F"],
    ["Europe/London", "C"],
    ["Asia/Tokyo", "C"],
    ["Australia/Sydney", "C"],
    ["Africa/Lagos", "C"],
  ])("else follows the time zone: %s is %s", (zone, unit) => {
    // The language must not overrule a zone that is clear.
    const language = unit === "F" ? "en-GB" : "en-US";
    expect(unitFor("auto", { zone, language, countryCode: null })).toBe(unit);
  });

  it("else follows the region of the language", () => {
    const zone = "America/Toronto";
    expect(unitFor("auto", { zone, language: "en-US", countryCode: null })).toBe("F");
    expect(unitFor("auto", { zone, language: "en-GB", countryCode: null })).toBe("C");
    expect(unitFor("auto", { ...anywhere, countryCode: null })).toBe("C");
  });
});
