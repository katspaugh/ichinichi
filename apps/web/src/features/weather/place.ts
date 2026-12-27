import { Option, Schema } from "effect";
import { cities, neighbours, regions } from "./zones";

/** Decimals kept: about ten kilometres. Enough for the weather, too little to find a home. */
const DECIMALS = 1;

/** The only kind of position that is stored, sent or kept in memory. */
export const RoundedPosition = Schema.Struct({
  lat: Schema.Finite.check(Schema.isBetween({ minimum: -90, maximum: 90 })),
  lon: Schema.Finite.check(Schema.isBetween({ minimum: -180, maximum: 180 })),
}).pipe(Schema.brand("RoundedPosition"));
export type RoundedPosition = typeof RoundedPosition.Type;

const decodePosition = Schema.decodeUnknownOption(RoundedPosition);

// Adding zero turns -0 into 0.
const roundOne = (value: number) => Number(value.toFixed(DECIMALS)) + 0;

export interface Coordinates {
  readonly latitude: number;
  readonly longitude: number;
}

/** Null for something that is no place on earth. */
export const roundIfValid = ({ latitude, longitude }: Coordinates): RoundedPosition | null =>
  Option.getOrNull(decodePosition({ lat: roundOne(latitude), lon: roundOne(longitude) }));

/** Makes a position too coarse to say where someone lives. */
export const round = ({ latitude, longitude }: Coordinates): RoundedPosition =>
  RoundedPosition.make({ lat: roundOne(latitude), lon: roundOne(longitude) });

/** A large city in the user's time zone. A guess that needs no question. */
export interface City {
  readonly position: RoundedPosition;
  readonly city: string;
  readonly country: string;
}

export const labelOf = ({ city, country }: City): string => `${city}, ${country}`;

/** The region of a language tag: "US" for "en-US". */
function regionOf(language: string): string | null {
  try {
    return new Intl.Locale(language).region ?? null;
  } catch {
    // INTENTIONAL: some systems report a language that is none.
    return null;
  }
}

/** Null if neither the time zone nor the language says where the user may be. */
export function cityOf(zone: string, language: string): City | null {
  const found =
    cities.get(zone) ??
    cities.get(neighbours.get(zone) ?? "") ??
    cities.get(regions.get(regionOf(language) ?? "") ?? "");
  if (!found) return null;
  const [latitude, longitude, city, country] = found;
  return { position: round({ latitude, longitude }), city, country };
}

export type Unit = "C" | "F";
export type UnitChoice = "auto" | Unit;

const usZones = new Set(
  [
    ...["New_York", "Chicago", "Denver", "Los_Angeles", "Phoenix", "Anchorage", "Honolulu"],
    ...["Detroit", "Indianapolis", "Boise", "Juneau", "Adak"],
  ].map((city) => `America/${city}`),
).add("Pacific/Honolulu");

export interface Whereabouts {
  readonly zone: string;
  readonly language: string;
  /** Two capital letters, or null if only the browser can tell where the user is. */
  readonly countryCode: string | null;
}

function isLikelyUS({ zone, language, countryCode }: Whereabouts): boolean {
  if (countryCode) return countryCode === "US";
  if (usZones.has(zone)) return true;
  if (/^(Europe|Asia|Africa|Australia|Pacific)\//.test(zone)) return false;
  return regionOf(language) === "US";
}

export function unitFor(choice: UnitChoice, whereabouts: Whereabouts): Unit {
  if (choice !== "auto") return choice;
  return isLikelyUS(whereabouts) ? "F" : "C";
}
