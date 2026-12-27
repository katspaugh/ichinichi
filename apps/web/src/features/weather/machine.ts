import type { Day, Note, Weather } from "@ichinichi/core";
import type { Command, Machine, Step } from "@ichinichi/machine";
import {
  cityOf,
  labelOf,
  unitFor,
  type City,
  type RoundedPosition,
  type Unit,
  type UnitChoice,
} from "./place";
import {
  settingsFrom,
  storedPlace,
  storedReplaces,
  storedSwitch,
  storedUnit,
  type Setting,
  type WeatherSettings,
} from "./settings";

export interface WeatherState extends WeatherSettings {
  readonly today: Day;
  /** Where the user probably is. Used until they share where they are. */
  readonly guess: City | null;
  /** The unit used here, if the user has not chosen one. */
  readonly localUnit: Unit;
  /** Today's weather, once it is known. */
  readonly weather: Weather | null;
  readonly asking:
    | { readonly _tag: "No" }
    | { readonly _tag: "Asking"; readonly attempts: number }
    /** It failed, and will be tried again. */
    | { readonly _tag: "Waiting"; readonly attempts: number };
  /** Counts requests. Whatever belongs to an earlier one is outdated. */
  readonly request: number;
  /** Today's note has its weather. Unsure again whenever the note changes. */
  readonly isSaved: boolean;
  /** `Naming`: the position is known, the name of the place not yet. */
  readonly locating: "Idle" | "Asking" | "Naming" | "Refused";
}

export type WeatherEvent =
  | { readonly _tag: "Answered"; readonly request: number; readonly weather: Weather }
  | { readonly _tag: "AskFailed"; readonly request: number }
  | { readonly _tag: "AskDue" }
  | { readonly _tag: "Saved"; readonly request: number }
  | { readonly _tag: "SaveFailed"; readonly request: number }
  | { readonly _tag: "SaveDue" }
  | { readonly _tag: "NoteChanged"; readonly day: Day }
  | { readonly _tag: "DayPassed"; readonly today: Day }
  /** The page is seen again, or the network is back. */
  | { readonly _tag: "Woke" }
  | { readonly _tag: "Switched"; readonly isOn: boolean }
  | { readonly _tag: "UnitChosen"; readonly unit: Unit }
  /** The user wants the app to use where they are. */
  | { readonly _tag: "PlaceAsked" }
  | { readonly _tag: "Located"; readonly position: RoundedPosition }
  | { readonly _tag: "PlaceRefused" };

export type WeatherCommand = Command &
  (
    | ({ readonly _tag: "Store" } & Setting & { readonly key: string })
    | {
        readonly _tag: "Ask";
        readonly request: number;
        readonly day: Day;
        readonly position: RoundedPosition;
        /** What the place is called, as far as known. */
        readonly city: string;
        readonly isGuess: boolean;
        readonly unit: UnitChoice;
      }
    | { readonly _tag: "AskLater" | "SaveLater"; readonly seconds: number }
    /** Adds the weather to the day's note, if there is one. Has no key: a save is never cut off. */
    | {
        readonly _tag: "Save";
        readonly request: number;
        readonly day: Day;
        readonly weather: Weather;
        readonly replaces: boolean;
      }
    | { readonly _tag: "Locate" }
    /** Ends a request that is under way, by taking its place. */
    | { readonly _tag: "StopAsking" }
  );

type Next = Step<WeatherState, WeatherCommand>;

export interface Device {
  readonly zone: string;
  readonly language: string;
  readonly today: Day;
}

export function startFrom(
  read: (key: string) => string | null,
  { zone, language, today }: Device,
): WeatherState {
  return {
    ...settingsFrom(read),
    today,
    guess: cityOf(zone, language),
    localUnit: unitFor("auto", { zone, language, countryCode: null }),
    weather: null,
    asking: { _tag: "No" },
    request: 0,
    isSaved: false,
    locating: "Idle",
  };
}

const store = (setting: Setting): WeatherCommand => ({ _tag: "Store", ...setting });

/** Asks for today's weather, if it is wanted and somebody knows where. */
function ask(state: WeatherState, attempts = 0): Next {
  const place = state.shared ?? state.guess;
  if (!state.isOn || !place) return [state, []];
  const request = state.request + 1;
  return [
    { ...state, request, asking: { _tag: "Asking", attempts } },
    [
      {
        _tag: "Ask",
        key: "ask",
        request,
        day: state.today,
        position: place.position,
        city: place.city,
        isGuess: !state.shared,
        unit: state.unit,
      },
    ],
  ];
}

function save(state: WeatherState): ReadonlyArray<WeatherCommand> {
  const { weather, isSaved, request, today, replaces, asking } = state;
  if (!weather || isSaved) return [];
  // While the changed place or unit is asked for, this is still the old weather.
  return [
    { _tag: "Save", request, day: today, weather, replaces: replaces && asking._tag === "No" },
  ];
}

const withCommands = (before: ReadonlyArray<WeatherCommand>, [state, commands = []]: Next): Next => [
  state,
  [...before, ...commands],
];

const retryIn = (attempts: number) => Math.min(1800, 30 * 2 ** attempts);

export const machine = (
  start: WeatherState,
): Machine<WeatherState, WeatherEvent, WeatherCommand> => ({ initial: ask(start), transition });

function transition(state: WeatherState, event: WeatherEvent): Next {
  switch (event._tag) {
    case "Answered": {
      if (event.request !== state.request || state.asking._tag !== "Asking") return [state];
      const { weather } = event;
      const { shared } = state;
      const isNamed = shared !== null && weather.city !== "" && weather.city !== shared.city;
      const place = isNamed ? { ...shared, city: weather.city } : shared;
      const next: WeatherState = {
        ...state,
        weather,
        shared: place,
        asking: { _tag: "No" },
        isSaved: state.isSaved && !state.replaces,
        locating: state.locating === "Naming" ? "Idle" : state.locating,
      };
      const named = isNamed && place ? storedPlace(place).slice(-1).map(store) : [];
      return [next, [...named, ...save(next)]];
    }
    case "AskFailed": {
      if (event.request !== state.request || state.asking._tag !== "Asking") return [state];
      const { attempts } = state.asking;
      return [
        {
          ...state,
          asking: { _tag: "Waiting", attempts: attempts + 1 },
          locating: state.locating === "Naming" ? "Idle" : state.locating,
        },
        [{ _tag: "AskLater", key: "later", seconds: retryIn(attempts) }],
      ];
    }
    case "AskDue":
      return state.asking._tag === "Waiting" ? ask(state, state.asking.attempts) : [state];
    case "Woke":
      return state.asking._tag === "Waiting"
        ? withCommands(save(state), ask(state, state.asking.attempts))
        : [state, save(state)];

    case "Saved":
      if (event.request !== state.request || state.asking._tag !== "No") return [state];
      return [
        { ...state, isSaved: true, replaces: false },
        state.replaces ? [store(storedReplaces(false))] : [],
      ];
    case "SaveFailed":
      if (event.request !== state.request) return [state];
      return [state, [{ _tag: "SaveLater", key: "save", seconds: 60 }]];
    case "SaveDue":
      return [state, save(state)];
    case "NoteChanged": {
      if (event.day !== state.today || !state.weather) return [state];
      // It may have been deleted and written anew. Saving looks before it writes.
      const next = state.isSaved ? { ...state, isSaved: false } : state;
      return [next, save(next)];
    }

    case "DayPassed": {
      if (event.today === state.today) return [state];
      const next = ask({
        ...forgetting(state),
        today: event.today,
        isSaved: false,
        replaces: false,
        locating: state.locating === "Naming" ? "Idle" : state.locating,
      });
      return withCommands(state.replaces ? [store(storedReplaces(false))] : [], next);
    }

    case "Switched": {
      if (event.isOn === state.isOn) return [state];
      const next: WeatherState = { ...forgetting(state), isOn: event.isOn, locating: "Idle" };
      const stored = store(storedSwitch(event.isOn));
      return event.isOn
        ? withCommands([stored], ask(next))
        : [next, [stored, { _tag: "StopAsking", key: "ask" }]];
    }
    case "UnitChosen": {
      const { unit } = event;
      if (unit === state.unit) return [state];
      const next: WeatherState = { ...state, unit };
      const stored = [store(storedUnit(unit))];
      const isInUse = state.weather?.unit === unit && state.asking._tag === "No";
      return isInUse
        ? [next, stored]
        : withCommands([...stored, store(storedReplaces(true))], ask({ ...next, replaces: true }));
    }

    case "PlaceAsked":
      if (!state.isOn || state.locating === "Asking" || state.locating === "Naming") return [state];
      return [{ ...state, locating: "Asking" }, [{ _tag: "Locate" }]];
    case "Located": {
      if (state.locating !== "Asking") return [state];
      const shared = { position: event.position, city: "" };
      return withCommands(
        [...storedPlace(shared), storedReplaces(true)].map(store),
        ask({ ...state, shared, replaces: true, locating: "Naming" }),
      );
    }
    case "PlaceRefused":
      return state.locating === "Asking" ? [{ ...state, locating: "Refused" }] : [state];
  }
}

/** Without today's weather, and deaf to answers that are still on their way. */
const forgetting = (state: WeatherState): WeatherState => ({
  ...state,
  weather: null,
  asking: { _tag: "No" },
  request: state.request + 1,
});

/** What to show for a day. A past day has only what its note has. */
export function weatherOn(state: WeatherState, day: Day, note: Note | null): Weather | null {
  if (!state.isOn) return null;
  return note?.weather ?? (day === state.today ? state.weather : null);
}

/** "Berlin, 3–9°C 🌧️" */
export function labelFor({ icon, temperatureLow, temperatureHigh, unit, city }: Weather): string {
  return `${city && `${city}, `}${temperatureLow}–${temperatureHigh}°${unit} ${icon}`;
}

export function placeLabel({ shared, guess }: WeatherState): string {
  if (shared) return shared.city || "Your location";
  return guess ? labelOf(guess) : "Location unavailable";
}

export const shownUnit = ({ unit, weather, localUnit }: WeatherState): Unit =>
  unit === "auto" ? (weather?.unit ?? localUnit) : unit;
