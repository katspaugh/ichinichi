import { compareDays, dayParts, type Day } from "@ichinichi/core";
import type { DaySummary, JournalError } from "@ichinichi/journal";
import type { Command, Machine, Step } from "@ichinichi/machine";
import type { Crashed } from "../../platform/crashed";

/** Days that have a note, each with its section types. */
export type Notes = ReadonlyMap<Day, ReadonlyArray<string>>;

export type CalendarState =
  | {
      readonly _tag: "Loading";
      /** What was known before. Shown until the list is there. */
      readonly notes: Notes;
      /** Days to look at again, because the list may predate the change. */
      readonly changed: ReadonlySet<Day>;
    }
  | { readonly _tag: "Failed"; readonly error: JournalError | Crashed }
  | { readonly _tag: "Ready"; readonly notes: Notes };

export type CalendarEvent =
  | { readonly _tag: "Listed"; readonly days: ReadonlyArray<DaySummary> }
  | { readonly _tag: "ListFailed"; readonly error: JournalError | Crashed }
  | { readonly _tag: "Retry" }
  /** The page is seen again, and may have missed changes. */
  | { readonly _tag: "Woke" }
  | { readonly _tag: "Changed"; readonly day: Day }
  /** `sectionTypes` is null when the day has no note. */
  | {
      readonly _tag: "Looked";
      readonly day: Day;
      readonly sectionTypes: ReadonlyArray<string> | null;
    };

export type CalendarCommand = Command &
  ({ readonly _tag: "List" } | { readonly _tag: "Look"; readonly day: Day });

const look = (day: Day): CalendarCommand => ({ _tag: "Look", key: `look:${day}`, day });

const list = (notes: Notes): Step<CalendarState, CalendarCommand> => [
  { _tag: "Loading", notes, changed: new Set() },
  [{ _tag: "List" }],
];

export const machine: Machine<CalendarState, CalendarEvent, CalendarCommand> = {
  initial: list(new Map()),
  transition: (state, event) => {
    switch (event._tag) {
      case "Listed": {
        if (state._tag !== "Loading") return [state];
        const notes = new Map(event.days.map(({ day, sectionTypes }) => [day, sectionTypes]));
        return [{ _tag: "Ready", notes }, [...state.changed].map(look)];
      }
      case "ListFailed":
        if (state._tag !== "Loading") return [state];
        if (state.notes.size > 0) {
          return [{ _tag: "Ready", notes: state.notes }, [...state.changed].map(look)];
        }
        return [{ _tag: "Failed", error: event.error }];
      case "Retry":
        return state._tag === "Failed" ? list(new Map()) : [state];
      case "Woke":
        return state._tag === "Ready" ? list(state.notes) : [state];
      case "Changed":
      case "Looked":
        if (state._tag === "Failed") return [state];
        if (state._tag === "Loading") {
          return [{ ...state, changed: new Set([...state.changed, event.day]) }];
        }
        if (event._tag === "Changed") return [state, [look(event.day)]];
        return [{ ...state, notes: withDay(state.notes, event.day, event.sectionTypes) }];
    }
  },
};

function withDay(notes: Notes, day: Day, sectionTypes: ReadonlyArray<string> | null): Notes {
  const next = new Map(notes);
  if (sectionTypes) next.set(day, sectionTypes);
  else next.delete(day);
  return next;
}

/** The nearest days before and after that have a note, or are today. */
export function neighbours(
  day: Day,
  noted: Iterable<Day>,
  today: Day,
): { readonly previous: Day | null; readonly next: Day | null } {
  let [previous, next]: [Day | null, Day | null] = [null, null];
  for (const other of [...noted, today]) {
    if (compareDays(other, today) > 0) continue;
    const order = compareDays(other, day);
    if (order < 0 && (!previous || compareDays(other, previous) > 0)) previous = other;
    if (order > 0 && (!next || compareDays(other, next) < 0)) next = other;
  }
  return { previous, next };
}

/** The latest day of a month that has a note. `month` is 1 to 12. */
export function latestIn(
  year: number,
  month: number,
  noted: Iterable<Day>,
  today: Day,
): Day | null {
  let latest: Day | null = null;
  for (const day of noted) {
    const parts = dayParts(day);
    if (parts.year !== year || parts.month !== month || compareDays(day, today) > 0) continue;
    if (!latest || compareDays(day, latest) > 0) latest = day;
  }
  return latest;
}
