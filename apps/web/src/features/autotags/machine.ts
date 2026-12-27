import { compareDays, dayParts, type Day } from "@ichinichi/core";
import type { Command, Machine, Step } from "@ichinichi/machine";
import { isOwnType } from "./activities";

type Names = ReadonlyArray<string>;

/** A note as the model sees it. */
export interface Entry {
  readonly day: Day;
  readonly text: string;
  /** Tells one text from another. */
  readonly hash: string;
  /** Its section types. */
  readonly types: Names;
}

/** What the model found in a text. Holds nothing of the text itself. */
export interface Result {
  readonly day: Day;
  readonly hash: string;
  /** The user's own section types that the model was asked about. */
  readonly custom: Names;
  readonly tags: Names;
}

export interface On {
  readonly _tag: "On";
  readonly year: number;
  readonly isLoaded: boolean;
  /** Days to look at again, because the list that is being read may predate the change. */
  readonly changed: ReadonlySet<Day>;
  readonly entries: ReadonlyMap<Day, Entry>;
  readonly results: ReadonlyMap<Day, Result>;
  /** What the model is busy with. May be of another year. */
  readonly running: Entry | null;
  /** What the model is doing. */
  readonly message: string;
  /** Why it is paused. */
  readonly problem: string | null;
}

/** Tags are found by a model on the device, and only if the user has agreed. */
export type AutoTagsState = { readonly _tag: "Off"; readonly year: number } | On;

export type AutoTagsEvent =
  | { readonly _tag: "Enabled" }
  | { readonly _tag: "Disabled" }
  | { readonly _tag: "YearSeen"; readonly year: number }
  | {
      readonly _tag: "Loaded";
      readonly year: number;
      readonly entries: ReadonlyArray<Entry>;
      /** What is stored from before. */
      readonly results: ReadonlyArray<Result>;
    }
  | { readonly _tag: "Changed"; readonly day: Day }
  | { readonly _tag: "Looked"; readonly day: Day; readonly entry: Entry | null }
  | { readonly _tag: "Progress"; readonly message: string }
  | { readonly _tag: "Tagged"; readonly result: Result }
  | { readonly _tag: "ModelFailed"; readonly message: string }
  /** Notes could not be read, or results not be read or stored. */
  | { readonly _tag: "Paused"; readonly message: string }
  /** Reads everything again, and stores what is not on the device yet. */
  | { readonly _tag: "Retry" }
  /** The page is seen again, and may have missed changes. */
  | { readonly _tag: "Woke" };

export type AutoTagsCommand = Command &
  (
    | { readonly _tag: "Remember"; readonly isOn: boolean }
    | { readonly _tag: "Load"; readonly year: number }
    /** Waits until the user has stopped typing. */
    | { readonly _tag: "Look"; readonly day: Day }
    | { readonly _tag: "Classify"; readonly entry: Entry; readonly custom: Names }
    /** Ends the model. */
    | { readonly _tag: "Stop" }
    | { readonly _tag: "Save"; readonly year: number; readonly results: ReadonlyArray<Result> }
  );

type Next = Step<AutoTagsState, AutoTagsCommand>;

const look = (day: Day): AutoTagsCommand => ({ _tag: "Look", key: `look:${day}`, day });
const load = (year: number): AutoTagsCommand => ({ _tag: "Load", key: "load", year });
const save = ({ year, results }: On): AutoTagsCommand => ({
  _tag: "Save",
  // One for each year, so that another year does not take its place.
  key: `save:${year}`,
  year,
  results: [...results.values()],
});

const begin = (
  year: number,
  { running, problem }: Pick<On, "running" | "problem"> = { running: null, problem: null },
): On => ({
  _tag: "On",
  year,
  isLoaded: false,
  changed: new Set(),
  entries: new Map(),
  results: new Map(),
  running,
  message: "",
  problem,
});

/** Reads the list again. What is known counts until it is there. */
const reload = (state: On): Next => [
  { ...state, isLoaded: false, changed: new Set() },
  [load(state.year)],
];

const customOf = ({ entries }: On): Names =>
  [...new Set([...entries.values()].flatMap(({ types }) => types.filter(isOwnType)))].sort();

const isFor = (result: Result | undefined, entry: Entry, custom: Names) =>
  result?.hash === entry.hash && result.custom.join() === custom.join();

/** Entries that the model has not seen as they are now, the newest first. */
export function pendingOf(state: On): Entry[] {
  const custom = customOf(state);
  return [...state.entries.values()]
    .filter((entry) => entry.text !== "" && !isFor(state.results.get(entry.day), entry, custom))
    .sort((a, b) => compareDays(b.day, a.day));
}

type Tags = ReadonlyMap<Day, Names>;
const noTags: Tags = new Map();
const known = new WeakMap<On["results"], { readonly entries: On["entries"]; readonly tags: Tags }>();

/** Tags of the texts as they are now. The same map as before if nothing else has changed. */
export function tagsOf(state: AutoTagsState): Tags {
  if (state._tag === "Off") return noTags;
  const { entries, results } = state;
  const before = known.get(results);
  if (before?.entries === entries) return before.tags;
  const custom = customOf(state);
  const tags = new Map(
    [...results.values()].flatMap((result): Array<[Day, Names]> => {
      const entry = entries.get(result.day);
      const isCurrent = entry && isFor(result, entry, custom);
      return isCurrent && result.tags.length > 0 ? [[result.day, result.tags]] : [];
    }),
  );
  known.set(results, { entries, tags });
  return tags;
}

/** Gives the model something to do if it has nothing. */
function proceed(state: On, before: ReadonlyArray<AutoTagsCommand> = []): Next {
  const isFree = state.isLoaded && !state.running && state.problem === null;
  const entry = isFree ? pendingOf(state)[0] : undefined;
  if (!entry) return [state, before];
  return [
    { ...state, running: entry, message: "" },
    [...before, { _tag: "Classify", key: "classify", entry, custom: customOf(state) }],
  ];
}

const without = <V>(map: ReadonlyMap<Day, V>, day: Day): ReadonlyMap<Day, V> =>
  new Map([...map].filter(([other]) => other !== day));

export const machine = (
  year: number,
  isOn: boolean,
): Machine<AutoTagsState, AutoTagsEvent, AutoTagsCommand> => ({
  initial: isOn ? [begin(year), [load(year)]] : [{ _tag: "Off", year }],
  transition: (state, event) => {
    if (state._tag === "Off") {
      if (event._tag === "YearSeen") return [{ _tag: "Off", year: event.year }];
      if (event._tag !== "Enabled") return [state];
      return [begin(state.year), [{ _tag: "Remember", isOn: true }, load(state.year)]];
    }
    switch (event._tag) {
      case "Enabled":
        return [state];
      case "Disabled":
        return [
          { _tag: "Off", year: state.year },
          [
            { _tag: "Remember", isOn: false },
            { _tag: "Stop", key: "classify" },
          ],
        ];
      case "YearSeen":
        if (event.year === state.year) return [state];
        // A pause lasts until the user tries again.
        return [begin(event.year, state), [load(event.year)]];
      case "Loaded": {
        if (event.year !== state.year) return [state];
        const entries = new Map(event.entries.map((entry) => [entry.day, entry]));
        const custom = customOf({ ...state, entries });
        const stored = new Map(event.results.map((result) => [result.day, result]));
        const missing = [...state.results.values()].filter((result) => {
          const entry = entries.get(result.day);
          return entry && isFor(result, entry, custom) && !isFor(stored.get(result.day), entry, custom);
        });
        const results = new Map(
          [...stored.values(), ...missing]
            .filter(({ day }) => entries.has(day))
            .map((result) => [result.day, result]),
        );
        const next = { ...state, isLoaded: true, changed: new Set<Day>(), entries, results };
        // Something could not be stored or removed before.
        const isStale = missing.length > 0 || event.results.some(({ day }) => !entries.has(day));
        return proceed(next, [...(isStale ? [save(next)] : []), ...[...state.changed].map(look)]);
      }
      case "Changed":
        if (dayParts(event.day).year !== state.year) return [state];
        if (state.isLoaded) return [state, [look(event.day)]];
        return [{ ...state, changed: new Set([...state.changed, event.day]) }];
      case "Looked": {
        const { day, entry } = event;
        if (dayParts(day).year !== state.year) return [state];
        if (!state.isLoaded) return [{ ...state, changed: new Set([...state.changed, day]) }];
        if (entry) return proceed({ ...state, entries: new Map(state.entries).set(day, entry) });
        const next = {
          ...state,
          entries: without(state.entries, day),
          results: without(state.results, day),
        };
        return proceed(next, state.results.has(day) ? [save(next)] : []);
      }
      case "Progress":
        return [{ ...state, message: event.message }];
      case "Tagged": {
        const { result } = event;
        const free = { ...state, running: null };
        const entry = state.entries.get(result.day);
        if (!entry || !isFor(result, entry, customOf(state))) return proceed(free);
        const next = { ...free, results: new Map(state.results).set(result.day, result) };
        return proceed(next, [save(next)]);
      }
      case "ModelFailed":
        return [{ ...state, running: null, problem: event.message }];
      case "Paused":
        return [{ ...state, problem: event.message }];
      case "Retry":
        if (state.problem === null) return [state];
        return reload({ ...state, problem: null });
      case "Woke":
        return reload(state);
    }
  },
});
