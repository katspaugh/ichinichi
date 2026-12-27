import { dayParts, type Day, type Weather } from "@ichinichi/core";
import { Context, Effect, Layer, Schema } from "effect";
import type { RoundedPosition, Unit } from "./place";

/** No network, or no useful answer. Ask again later. */
export class NoForecast extends Schema.TaggedError<NoForecast>()("NoForecast", {}) {}

export type Forecast = Omit<Weather, "city">;

export interface PlaceName {
  /** Empty if not known. */
  readonly city: string;
  /** Two capital letters. */
  readonly countryCode: string | null;
}

/** By WMO weather code, see https://open-meteo.com/en/docs */
const icons = new Map(
  (
    [
      ["☀️", [0]],
      ["🌤️", [1]],
      ["⛅", [2]],
      ["☁️", [3]],
      ["🌫️", [45, 48]],
      ["🌧️", [51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 82]],
      ["🌨️", [71, 73, 77, 85, 86]],
      ["❄️", [75]],
      ["🌦️", [80, 81]],
      ["⛈️", [95, 96, 99]],
    ] as const
  ).flatMap(([icon, codes]) => codes.map((code) => [code as number, icon] as const)),
);

const Daily = Schema.Struct({
  daily: Schema.Struct({
    time: Schema.NonEmptyArray(Schema.String),
    temperature_2m_max: Schema.NonEmptyArray(Schema.Finite),
    temperature_2m_min: Schema.NonEmptyArray(Schema.Finite),
    weather_code: Schema.NonEmptyArray(Schema.Finite),
  }),
});

const Text = Schema.optionalKey(Schema.String);
const Place = Schema.Struct({
  address: Schema.Struct({
    city: Text,
    town: Text,
    village: Text,
    municipality: Text,
    county: Text,
    country_code: Text,
  }),
});

const pad = (value: number, width: number) => String(value).padStart(width, "0");
const isoDate = (day: Day) => {
  const { year, month, day: date } = dayParts(day);
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(date, 2)}`;
};
// Adding zero turns -0 into 0.
const whole = (degrees: number) => Math.round(degrees) + 0;

const make = (fetch: typeof globalThis.fetch) => {
  const ask = <S extends Schema.Codec<unknown, unknown>>(schema: S, url: string) =>
    Effect.tryPromise({
      try: async (signal) => {
        const response = await fetch(url, {
          signal,
          credentials: "omit",
          referrerPolicy: "no-referrer",
        });
        if (!response.ok) throw new Error(`Status ${response.status}`);
        return (await response.json()) as unknown;
      },
      catch: () => new NoForecast(),
    }).pipe(
      Effect.timeout("5 seconds"),
      Effect.flatMap(Schema.decodeUnknownEffect(schema)),
      Effect.mapError(() => new NoForecast()),
    );

  return Forecasts.of({
    forecast: Effect.fn("Forecasts.forecast")(function* (day, { lat, lon }, unit) {
      const date = isoDate(day);
      const query = new URLSearchParams({
        latitude: String(lat),
        longitude: String(lon),
        daily: "temperature_2m_max,temperature_2m_min,weather_code",
        timezone: "auto",
        start_date: date,
        end_date: date,
        ...(unit === "F" && { temperature_unit: "fahrenheit" }),
      });
      const { daily } = yield* ask(Daily, `https://api.open-meteo.com/v1/forecast?${query}`);
      if (daily.time[0] !== date) return yield* new NoForecast();
      return {
        icon: icons.get(daily.weather_code[0]) ?? "🌡️",
        temperatureHigh: whole(daily.temperature_2m_max[0]),
        temperatureLow: whole(daily.temperature_2m_min[0]),
        unit,
      };
    }),

    placeName: ({ lat, lon }) =>
      ask(
        Place,
        `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=json&zoom=10`,
      ).pipe(
        Effect.map(({ address }) => ({
          city:
            address.city ||
            address.town ||
            address.village ||
            address.municipality ||
            address.county ||
            "",
          countryCode: address.country_code?.toUpperCase() || null,
        })),
        Effect.orElseSucceed(() => ({ city: "", countryCode: null })),
      ),
  });
};

/** The weather service. It learns a rounded position and a date, nothing else. */
export class Forecasts extends Context.Service<
  Forecasts,
  {
    readonly forecast: (
      day: Day,
      position: RoundedPosition,
      unit: Unit,
    ) => Effect.Effect<Forecast, NoForecast>;
    /** Never fails: weather without the name of a city is still weather. */
    readonly placeName: (position: RoundedPosition) => Effect.Effect<PlaceName>;
  }
>()("@ichinichi/web/Forecasts") {
  /** `fetch` is a parameter, so that no test can reach the network by accident. */
  static readonly layer = (fetch: typeof globalThis.fetch) =>
    Layer.sync(Forecasts, () => make(fetch));
}
