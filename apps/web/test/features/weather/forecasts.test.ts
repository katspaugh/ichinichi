import { parseDay, type Day } from "@ichinichi/core";
import { runTest } from "@ichinichi/testing";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { Forecasts, NoForecast } from "../../../src/features/weather/forecasts";
import { round } from "../../../src/features/weather/place";

const today = parseDay("27-12-2026") as Day;
const position = round({ latitude: 52.516275, longitude: 13.377704 });

/** Answers instead of the network, by host. A function may throw, like `fetch` does offline. */
const answering = (answers: { forecast?: () => Response; place?: () => Response }) => {
  const asked: URL[] = [];
  const fetch = async (address: string | URL | Request) => {
    const url = new URL(String(address));
    asked.push(url);
    const answer = url.hostname === "api.open-meteo.com" ? answers.forecast : answers.place;
    if (!answer) throw new Error(`Nobody expected ${url.hostname}`);
    return answer();
  };
  return { asked, layer: Forecasts.layer(fetch) };
};
const daily = (change: object = {}) =>
  Response.json({
    daily: {
      time: ["2026-12-27"],
      temperature_2m_max: [8.6],
      temperature_2m_min: [-0.4],
      weather_code: [61],
      ...change,
    },
  });
const forecast = (layer: ReturnType<typeof answering>["layer"], unit: "C" | "F" = "C") =>
  Effect.flatMap(Forecasts, (service) => service.forecast(today, position, unit)).pipe(Effect.provide(layer));
const placeName = (layer: ReturnType<typeof answering>["layer"]) =>
  Effect.flatMap(Forecasts, (service) => service.placeName(position)).pipe(Effect.provide(layer));

describe("the forecast", () => {
  it("has whole degrees and an icon", async () => {
    const { layer } = answering({ forecast: () => daily() });
    const found = await runTest(forecast(layer));
    expect(found).toEqual({ icon: "🌧️", temperatureHigh: 9, temperatureLow: 0, unit: "C" });
    expect(Object.is(found.temperatureLow, 0)).toBe(true);
  });

  it("is asked for one day and a rounded position, and tells nothing else", async () => {
    const { asked, layer } = answering({ forecast: () => daily() });
    await runTest(forecast(layer));
    await runTest(forecast(layer, "F"));
    expect(asked.map(({ origin, pathname }) => origin + pathname)).toEqual([
      "https://api.open-meteo.com/v1/forecast",
      "https://api.open-meteo.com/v1/forecast",
    ]);
    const celsius = {
      latitude: "52.5",
      longitude: "13.4",
      daily: "temperature_2m_max,temperature_2m_min,weather_code",
      timezone: "auto",
      start_date: "2026-12-27",
      end_date: "2026-12-27",
    };
    expect(asked.map(({ searchParams }) => Object.fromEntries(searchParams))).toEqual([
      celsius,
      { ...celsius, temperature_unit: "fahrenheit" },
    ]);
  });

  it.each([
    [0, "☀️"],
    [1, "🌤️"],
    [2, "⛅"],
    [3, "☁️"],
    [45, "🌫️"],
    [51, "🌧️"],
    [71, "🌨️"],
    [75, "❄️"],
    [80, "🌦️"],
    [95, "⛈️"],
    [99, "⛈️"],
    [999, "🌡️"],
  ])("shows weather code %i as %s", async (code, icon) => {
    const { layer } = answering({ forecast: () => daily({ weather_code: [code] }) });
    expect((await runTest(forecast(layer))).icon).toBe(icon);
  });

  it.each([
    ["the network is gone", () => { throw new TypeError("Failed to fetch"); }],
    ["the service has a problem", () => new Response("{}", { status: 500 })],
    ["the answer is no JSON", () => new Response("<html>")],
    ["there is no forecast in it", () => Response.json({ hourly: {} })],
    ["a temperature is missing", () => daily({ temperature_2m_min: [null] })],
    ["it is for another day", () => daily({ time: ["2026-12-26"] })],
  ])("is none when %s", async (_, answer) => {
    const { layer } = answering({ forecast: answer });
    expect(await runTest(Effect.flip(forecast(layer)))).toBeInstanceOf(NoForecast);
  });
});

describe("the name of a place", () => {
  it.each([
    [{ city: "Berlin", town: "Mitte", country_code: "de" }, "Berlin", "DE"],
    [{ town: "Smallville", country_code: "us" }, "Smallville", "US"],
    [{ village: "Hamlet", country_code: "gb" }, "Hamlet", "GB"],
    [{ municipality: "Commune" }, "Commune", null],
    [{ county: "Westland", country_code: "de" }, "Westland", "DE"],
    [{}, "", null],
  ])("is taken from %j", async (address, city, countryCode) => {
    const { asked, layer } = answering({ place: () => Response.json({ address }) });
    expect(await runTest(placeName(layer))).toEqual({ city, countryCode });
    expect(asked[0].href).toBe(
      "https://nominatim.openstreetmap.org/reverse?lat=52.5&lon=13.4&format=json&zoom=10",
    );
  });

  it("is left out when it cannot be found: the weather is worth more", async () => {
    const nothing = { city: "", countryCode: null };
    const refused = answering({ place: () => new Response("{}", { status: 500 }) });
    expect(await runTest(placeName(refused.layer))).toEqual(nothing);
    const offline = answering({ place: () => { throw new TypeError("Failed to fetch"); } });
    expect(await runTest(placeName(offline.layer))).toEqual(nothing);
  });
});
