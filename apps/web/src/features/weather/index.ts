import { Effect, Layer, Stream } from "effect";
import { readSetting, writeSetting } from "../../platform/storage";
import { Today } from "../../platform/today";
import { wakes } from "../../platform/wake";
import { userLocale } from "../../ui/dates";
import type { Feature } from "../../ui/feature";
import { Forecasts } from "./forecasts";
import { locate } from "./locate";
import { DailyWeather } from "./service";
import { WeatherLabel, WeatherSettings } from "./Weather";

const online = Stream.suspend(() => Stream.fromEventListener(window, "online")).pipe(
  Stream.map(() => undefined),
);

const layer = Layer.unwrap(
  Effect.map(Today, ({ day }) =>
    DailyWeather.layerOn({
      readSetting,
      writeSetting,
      zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      language: userLocale(),
      today: day,
      wakes: Stream.merge(wakes, online),
      locate: Effect.suspend(() => locate(navigator.geolocation)),
    }),
  ),
).pipe(Layer.provide(Forecasts.layer((...request) => globalThis.fetch(...request))));

export const weather: Feature = {
  name: "weather",
  layer,
  DayHeader: WeatherLabel,
  SettingsSection: WeatherSettings,
};
