import type { SavedWeather } from "../types";

export function isSameWeather(
  a: SavedWeather | null | undefined,
  b: SavedWeather | null | undefined,
): boolean {
  if (!a || !b) return !a && !b;
  return (
    a.icon === b.icon &&
    a.temperatureHigh === b.temperatureHigh &&
    a.temperatureLow === b.temperatureLow &&
    a.unit === b.unit &&
    a.city === b.city
  );
}
