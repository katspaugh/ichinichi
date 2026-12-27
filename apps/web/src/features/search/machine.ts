import type { Day } from "@ichinichi/core";
import type { JournalError } from "@ichinichi/journal";
import type { Command, Machine, Step } from "@ichinichi/machine";
import type { Crashed } from "../../platform/crashed";
import {
  find,
  indexOf,
  withNote,
  type ExtraTags,
  type SearchIndex,
  type SearchNote,
  type SearchResult,
} from "./find";

/** How many results are drawn at first, and added each time the end is seen. */
export const PAGE = 50;

/** The notes, kept in memory from the first search until the app is closed. */
export type Notes =
  /** Nobody has searched yet. */
  | { readonly _tag: "Unread" }
  | {
      readonly _tag: "Reading";
      /** What was read before. Searched until the new list is there. */
      readonly known: SearchIndex | null;
      /** Days to look at again, because the list may predate the change. */
      readonly changed: ReadonlySet<Day>;
    }
  | { readonly _tag: "Failed"; readonly error: JournalError | Crashed }
  | {
      readonly _tag: "Ready";
      readonly index: SearchIndex;
      /** A change may be missing. It is read again as soon as somebody searches. */
      readonly isStale: boolean;
      /** Why it is still stale after an attempt to read it again. */
      readonly error: JournalError | Crashed | null;
    };

export interface Panel {
  readonly tag: string | null;
  readonly query: string;
  readonly results: ReadonlyArray<SearchResult>;
  /** The place of the selected result. 0 if there is none. */
  readonly selected: number;
  /** How many results are drawn. */
  readonly shown: number;
}

export interface SearchState {
  readonly notes: Notes;
  /** Tags that were found in notes without a section. */
  readonly tags: ExtraTags;
  /** Null while the search is closed. */
  readonly panel: Panel | null;
}

export type SearchEvent =
  | { readonly _tag: "Opened"; readonly tag: string | null }
  | { readonly _tag: "Closed" }
  | { readonly _tag: "Typed"; readonly query: string }
  | { readonly _tag: "Moved"; readonly step: 1 | -1 }
  /** Opens a day. Without one: the selected result. */
  | { readonly _tag: "Chosen"; readonly day?: Day }
  /** The user has scrolled to the last result that is drawn. */
  | { readonly _tag: "EndSeen" }
  | { readonly _tag: "Listed"; readonly notes: ReadonlyArray<SearchNote> }
  | { readonly _tag: "ListFailed"; readonly error: JournalError | Crashed }
  | { readonly _tag: "Retry" }
  | { readonly _tag: "Changed"; readonly day: Day }
  /** `note` is null when the day has none. */
  | { readonly _tag: "Looked"; readonly day: Day; readonly note: SearchNote | null }
  /** The day has changed, but its note could not be read. */
  | { readonly _tag: "LookFailed"; readonly day: Day; readonly error: JournalError | Crashed }
  | { readonly _tag: "Tagged"; readonly tags: ExtraTags }
  /** The page is seen again, and may have missed changes. */
  | { readonly _tag: "Woke" }
  /** The journal had trouble with a record, so a change may be missing. */
  | { readonly _tag: "Missed" };

export type SearchCommand = Command &
  (
    | { readonly _tag: "Read" }
    | { readonly _tag: "Look"; readonly day: Day }
    | { readonly _tag: "Go"; readonly day: Day }
  );

type Next = Step<SearchState, SearchCommand>;

const look = (day: Day): SearchCommand => ({ _tag: "Look", key: `look:${day}`, day });
const read: SearchCommand = { _tag: "Read", key: "read" };

export const machine: Machine<SearchState, SearchEvent, SearchCommand> = {
  initial: [{ notes: { _tag: "Unread" }, tags: new Map(), panel: null }],
  transition,
};

function transition(state: SearchState, event: SearchEvent): Next {
  const { notes, panel } = state;
  switch (event._tag) {
    case "Opened":
      if (panel && panel.tag === event.tag) return [state];
      return withNotes({ ...state, panel: search(state, { tag: event.tag, query: "" }) });
    case "Closed":
      return [panel ? { ...state, panel: null } : state];
    case "Typed":
      if (!panel || panel.query === event.query) return [state];
      return [{ ...state, panel: search(state, { ...panel, query: event.query }) }];
    case "Moved": {
      if (!panel) return [state];
      const last = Math.max(0, panel.results.length - 1);
      return [{ ...state, panel: select(panel, clamp(panel.selected + event.step, last)) }];
    }
    case "Chosen": {
      const day = event.day ?? panel?.results[panel.selected]?.day;
      if (!panel || !day) return [state];
      return [{ ...state, panel: null }, [{ _tag: "Go", day }]];
    }
    case "EndSeen":
      if (!panel || panel.shown >= panel.results.length) return [state];
      return [{ ...state, panel: { ...panel, shown: panel.shown + PAGE } }];

    case "Listed": {
      if (notes._tag !== "Reading") return [state];
      return ready(state, indexOf(event.notes), notes.changed, null);
    }
    case "ListFailed":
      if (notes._tag !== "Reading") return [state];
      if (notes.known) return ready(state, notes.known, notes.changed, event.error);
      return [{ ...state, notes: { _tag: "Failed", error: event.error } }];
    case "Retry":
      return withNotes(state);
    case "Woke":
      // The changes that were missed may be of days that were read already.
      if (notes._tag === "Reading") {
        return [{ ...state, notes: { ...notes, changed: new Set() } }, [read]];
      }
      if (notes._tag !== "Ready") return [state];
      return withNotes({ ...state, notes: { ...notes, isStale: true } });

    case "Missed":
      // Reading causes this too, for records that are damaged. So it does not read again.
      return [notes._tag === "Ready" ? { ...state, notes: { ...notes, isStale: true } } : state];

    case "Changed":
    case "Looked":
    case "LookFailed":
      if (notes._tag === "Reading") {
        const changed = new Set([...notes.changed, event.day]);
        return [{ ...state, notes: { ...notes, changed } }];
      }
      if (notes._tag !== "Ready") return [state];
      if (event._tag === "Changed") return [state, [look(event.day)]];
      if (event._tag === "LookFailed") {
        return [{ ...state, notes: { ...notes, isStale: true, error: event.error } }];
      }
      return [
        refreshed({
          ...state,
          notes: { ...notes, index: withNote(notes.index, event.day, event.note) },
        }),
      ];
    case "Tagged":
      return [refreshed({ ...state, tags: event.tags })];
  }
}

const clamp = (place: number, last: number) => Math.min(Math.max(place, 0), last);

/** Reads the notes if somebody is searching and they are not there or outdated. */
function withNotes(state: SearchState): Next {
  const { notes, panel } = state;
  if (!panel || notes._tag === "Reading") return [state];
  if (notes._tag === "Ready" && !notes.isStale) return [state];
  const known = notes._tag === "Ready" ? notes.index : null;
  return [{ ...state, notes: { _tag: "Reading", known, changed: new Set() } }, [read]];
}

const ready = (
  state: SearchState,
  index: SearchIndex,
  changed: ReadonlySet<Day>,
  error: JournalError | Crashed | null,
): Next => [
  refreshed({ ...state, notes: { _tag: "Ready", index, isStale: error !== null, error } }),
  [...changed].map(look),
];

const indexIn = ({ notes }: SearchState): SearchIndex =>
  (notes._tag === "Ready" ? notes.index : notes._tag === "Reading" ? notes.known : null) ?? [];

/** A panel with the answer to a new question. */
function search(state: SearchState, { tag, query }: Pick<Panel, "tag" | "query">): Panel {
  const results = find(indexIn(state), { tag, query }, state.tags);
  return { tag, query, results, selected: 0, shown: PAGE };
}

/** The same question, answered from other notes. The selection stays on its day. */
function refreshed(state: SearchState): SearchState {
  const { panel } = state;
  if (!panel) return state;
  const next = search(state, panel);
  const day = panel.results[panel.selected]?.day;
  const place = next.results.findIndex((result) => result.day === day);
  const last = Math.max(0, next.results.length - 1);
  const selected = place < 0 ? clamp(panel.selected, last) : place;
  return { ...state, panel: select({ ...next, shown: panel.shown }, selected) };
}

/** Selects a result, and draws enough of them to show it. */
const select = (panel: Panel, selected: number): Panel => ({
  ...panel,
  selected,
  shown: selected < panel.shown ? panel.shown : selected + PAGE,
});
