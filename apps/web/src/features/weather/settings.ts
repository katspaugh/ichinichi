import { roundIfValid, type RoundedPosition, type UnitChoice } from "./place";

// The names that the old app uses.
const SHOW = "dailynote_show_weather_v1";
const UNIT = "dailynote_temp_unit_v1";
const LABEL = "dailynote_location_v1";
const KIND = "dailynote_location_kind_v1";
const LAT = "dailynote_location_lat_v1";
const LON = "dailynote_location_lon_v1";
/** New: the user chose another place or unit, and today's note does not have it yet. */
const REPLACE = "dailynote_weather_replace_v1";

/** Where the user is. They agreed to share it. */
export interface SharedPlace {
  readonly position: RoundedPosition;
  /** Empty until it is known. */
  readonly city: string;
}

export interface WeatherSettings {
  readonly isOn: boolean;
  readonly unit: UnitChoice;
  readonly shared: SharedPlace | null;
  /** The next answer replaces what today's note has. */
  readonly replaces: boolean;
}

export interface Setting {
  readonly key: string;
  readonly value: string | null;
}

export const storedSwitch = (isOn: boolean): Setting => ({ key: SHOW, value: String(isOn) });
export const storedUnit = (unit: UnitChoice): Setting => ({ key: UNIT, value: unit });
export const storedReplaces = (replaces: boolean): Setting => ({
  key: REPLACE,
  value: replaces ? "1" : null,
});
export const storedPlace = ({ position, city }: SharedPlace): ReadonlyArray<Setting> => [
  { key: KIND, value: "precise" },
  { key: LAT, value: String(position.lat) },
  { key: LON, value: String(position.lon) },
  { key: LABEL, value: city || null },
];

/** An empty text is no number either. */
const numberIn = (text: string | null) => (text ? Number(text) : Number.NaN);

function sharedPlace(read: (key: string) => string | null): SharedPlace | null {
  // The old app also stores the city it guessed. A new guess is better: people travel.
  if (read(KIND) !== "precise") return null;
  const position = roundIfValid({ latitude: numberIn(read(LAT)), longitude: numberIn(read(LON)) });
  return position && { position, city: read(LABEL) ?? "" };
}

export function settingsFrom(read: (key: string) => string | null): WeatherSettings {
  const unit = read(UNIT);
  return {
    isOn: read(SHOW) !== "false",
    unit: unit === "C" || unit === "F" ? unit : "auto",
    shared: sharedPlace(read),
    replaces: read(REPLACE) === "1",
  };
}
