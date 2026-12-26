import {
  canEdit,
  includes,
  isBlank,
  mergeContent,
  type Day,
  type Note,
} from "@ichinichi/core";
import type { JournalError } from "@ichinichi/journal";
import type { Command, Machine, Step } from "@ichinichi/machine";
import type { Crashed } from "../../platform/crashed";
import {
  blocksOf,
  newId,
  withEntry,
  withoutBlankEntries,
  withoutEntry,
  type Blocks,
} from "./entries";

export type EditorError = JournalError | Crashed;

export type Save =
  | { readonly _tag: "Idle" }
  /** `changed`: the stored note changed meanwhile, so read it afterwards. */
  | { readonly _tag: "Saving"; readonly sent: Blocks; readonly attempts: number; readonly changed: boolean }
  | { readonly _tag: "Failed"; readonly error: EditorError; readonly attempts: number };

export interface Open {
  readonly _tag: "Open";
  readonly day: Day;
  readonly today: Day;
  /** The day was empty when it was opened, so it may still be filled in. */
  readonly wasEmpty: boolean;
  /** The stored note that `text` is based on. */
  readonly base: Note | null;
  /** What the user sees. */
  readonly text: Blocks;
  readonly save: Save;
  /** Counts finished saves. A read that began before the last one is outdated. */
  readonly epoch: number;
  /** The entry being written in the box for new entries. */
  readonly composer: string | null;
  /** The entry that was finished last. */
  readonly finished: string | null;
  /** The last edit from the screen that `text` includes. */
  readonly seen: number;
}

export type EditorState =
  | { readonly _tag: "Loading"; readonly day: Day; readonly today: Day }
  | {
      readonly _tag: "Unreadable";
      readonly day: Day;
      readonly today: Day;
      readonly error: EditorError;
    }
  | Open;

export type Region =
  /** The whole note as one text. */
  | { readonly _tag: "Note" }
  | { readonly _tag: "Entry"; readonly id: string }
  /** The box for a new entry. `rule` starts the entry if there is none yet. */
  | { readonly _tag: "Composer"; readonly rule: string };

export type EditorEvent =
  | { readonly _tag: "Read"; readonly note: Note | null; readonly epoch: number }
  | { readonly _tag: "ReadFailed"; readonly error: EditorError }
  /** `before` is what the screen showed, which may be behind `text`. */
  | {
      readonly _tag: "Edited";
      readonly region: Region;
      readonly before: Blocks;
      readonly after: Blocks;
      readonly seq: number;
    }
  | { readonly _tag: "EntryFinished" }
  | { readonly _tag: "EntryRemoved"; readonly id: string }
  /** The day is no longer on screen. */
  | { readonly _tag: "Left" }
  | { readonly _tag: "Saved"; readonly note: Note }
  | { readonly _tag: "SaveFailed"; readonly error: EditorError }
  | { readonly _tag: "RetryDue" }
  | { readonly _tag: "Retry" }
  /** The stored note changed, here or elsewhere. */
  | { readonly _tag: "Changed" }
  | { readonly _tag: "DayPassed"; readonly today: Day };

export type EditorCommand = Command &
  (
    | { readonly _tag: "Read"; readonly epoch: number }
    /** Has no key, so nothing ever cancels it. */
    | { readonly _tag: "Save"; readonly blocks: Blocks; readonly base: Note | null }
    | { readonly _tag: "RetryLater" | "FinishLater"; readonly seconds: number }
    | { readonly _tag: "TellKeptBoth" }
  );

type Next = Step<EditorState, EditorCommand>;

const read = (epoch: number): EditorCommand => ({ _tag: "Read", key: "read", epoch });
const finishLater: EditorCommand = { _tag: "FinishLater", key: "finish", seconds: 600 };

/** Failures that may pass by themselves. */
const passing: ReadonlySet<EditorError["_tag"]> = new Set([
  "StoreFull",
  "StoreUnavailable",
  "JournalBusy",
  "Crashed",
]);

/** `entries`: a box and a list. `page`: one free text. `closed`: read only. */
export function modeOf(state: Open): "entries" | "page" | "closed" {
  if (state.day === state.today || state.composer !== null) return "entries";
  return canEdit(state.day, { today: state.today, isEmpty: state.wasEmpty }) ? "page" : "closed";
}

const same = (a: Blocks, b: Blocks) =>
  a === b || (a.length === b.length && a.every((block, i) => block === b[i]));

/** Whether storing `a` gives the same note as storing `b`. */
const sameNote = (a: Blocks, b: Blocks) => same(a, b) || (isBlank(a) && isBlank(b));

const stored = (state: Open): Blocks => state.base?.blocks ?? [];

/** Whether closing the page now would lose something. */
export const isUnsaved = (state: EditorState) =>
  state._tag === "Open" && (state.save._tag !== "Idle" || !sameNote(state.text, stored(state)));

const merge = (base: Blocks, a: Blocks, b: Blocks) => {
  const content = (blocks: Blocks) => ({ blocks, weather: null });
  return mergeContent(content(base), content(a), content(b));
};

export const machine = (day: Day, today: Day): Machine<EditorState, EditorEvent, EditorCommand> => ({
  initial: [{ _tag: "Loading", day, today }, [read(0)]],
  transition: (state, event) =>
    state._tag === "Open" ? whileOpen(state, event) : beforeOpen(state, event),
});

function beforeOpen(state: Exclude<EditorState, Open>, event: EditorEvent): Next {
  const { day, today } = state;
  switch (event._tag) {
    case "Read":
      return [
        {
          _tag: "Open",
          day,
          today,
          wasEmpty: isBlank(event.note?.blocks ?? []),
          base: event.note,
          text: event.note?.blocks ?? [],
          save: { _tag: "Idle" },
          epoch: 0,
          composer: null,
          finished: null,
          seen: 0,
        },
      ];
    case "ReadFailed":
      return [{ _tag: "Unreadable", day, today, error: event.error }];
    case "Changed":
      return [state, [read(0)]];
    case "Retry":
      return state._tag === "Unreadable" ? [{ _tag: "Loading", day, today }, [read(0)]] : [state];
    case "DayPassed":
      return [{ ...state, today: event.today }];
    default:
      return [state];
  }
}

function whileOpen(state: Open, event: EditorEvent): Next {
  const { save } = state;
  switch (event._tag) {
    case "Edited":
      return edited(state, event);
    case "EntryFinished":
      if (state.composer === null) return [state];
      return [{ ...state, composer: null, finished: state.composer }];
    case "EntryRemoved":
      return saveIfNeeded({ ...state, text: withoutEntry(state.text, event.id) });
    case "Left": {
      const text = withoutBlankEntries(state.text);
      return saveIfNeeded({
        ...state,
        text: same(text, state.text) ? state.text : text,
        composer: null,
        finished: null,
        wasEmpty: isBlank(text),
      });
    }

    case "Read":
      // The save answers with everything stored, so this is only needed after it.
      if (save._tag === "Saving") return [{ ...state, save: { ...save, changed: true } }];
      if (event.epoch !== state.epoch) return [state, [read(state.epoch)]];
      return changedElsewhere(state, event.note);
    case "Changed":
      if (save._tag === "Saving") return [{ ...state, save: { ...save, changed: true } }];
      return [state, [read(state.epoch)]];

    case "Saved": {
      if (save._tag !== "Saving") return [state];
      const next = rebased(state, save.sent, event.note);
      const [after, commands = []] = saveIfNeeded({
        ...next.state,
        save: { _tag: "Idle" },
        epoch: state.epoch + 1,
      });
      if (!save.changed) return [after, [...next.commands, ...commands]];
      if (after._tag === "Open" && after.save._tag === "Saving") {
        return [
          { ...after, save: { ...after.save, changed: true } },
          [...next.commands, ...commands],
        ];
      }
      return [after, [...next.commands, ...commands, read(state.epoch + 1)]];
    }
    case "SaveFailed": {
      if (save._tag !== "Saving") return [state];
      const attempts = save.attempts + 1;
      const seconds = Math.min(60, 2 ** attempts);
      return [
        { ...state, save: { _tag: "Failed", error: event.error, attempts } },
        passing.has(event.error._tag) ? [{ _tag: "RetryLater", key: "retry", seconds }] : [],
      ];
    }
    case "RetryDue":
    case "Retry":
      return save._tag === "Failed" ? saveIfNeeded(state) : [state];

    // The text on screen is still the last known one. A save will report trouble.
    case "ReadFailed":
      return [state];
    case "DayPassed":
      return event.today === state.today ? [state] : [dayPassed(state, event.today)];
  }
}

function dayPassed(state: Open, today: Day): Open {
  // Only an older day that is being filled in stays open because it was empty.
  const isRecent = canEdit(state.day, { today: state.today, isEmpty: false });
  return { ...state, today, wasEmpty: isRecent ? isBlank(state.text) : state.wasEmpty };
}

/** Edits are taken in any layout: one that arrives late is still the user's writing. */
function edited(state: Open, event: Extract<EditorEvent, { _tag: "Edited" }>): Next {
  const { region, before, after, seq } = event;
  const apply = (current: Blocks) =>
    same(current, before) ? after : merge(before, after, current).blocks;

  if (region._tag === "Note") {
    return saveIfNeeded({ ...state, seen: seq, text: apply(state.text) });
  }
  if (region._tag === "Entry") {
    const text = withEntry(state.text, region.id, apply(blocksOf(state.text, region.id)));
    return saveIfNeeded({ ...state, seen: seq, text });
  }

  const open = state.composer ?? (isBlank(before) ? null : state.finished);
  if (open === null) {
    if (isBlank(after)) return [{ ...state, seen: seq }];
    const composer = newId(state.text, region.rule);
    const [next, commands = []] = saveIfNeeded({
      ...state,
      seen: seq,
      text: [...state.text, region.rule, ...after],
      composer,
    });
    return [next, [...commands, finishLater]];
  }
  const blocks = apply(blocksOf(state.text, open));
  const isEmptied = state.composer !== null && isBlank(blocks);
  const [next, commands = []] = saveIfNeeded({
    ...state,
    seen: seq,
    text: isEmptied ? withoutEntry(state.text, open) : withEntry(state.text, open, blocks),
    composer: isEmptied ? null : state.composer,
  });
  return [next, state.composer === null ? commands : [...commands, finishLater]];
}

/** Starts a save if there is something to store and none is running. */
function saveIfNeeded(state: Open): Next {
  if (state.save._tag === "Saving") return [state];
  if (sameNote(state.text, stored(state))) {
    return [state.save._tag === "Idle" ? state : { ...state, save: { _tag: "Idle" } }];
  }
  const attempts = state.save._tag === "Failed" ? state.save.attempts : 0;
  return [
    { ...state, save: { _tag: "Saving", sent: state.text, attempts, changed: false } },
    [{ _tag: "Save", blocks: state.text, base: state.base }],
  ];
}

/** Puts what is on screen on top of a newer stored note. `from` is their common past. */
function rebased(
  state: Open,
  from: Blocks,
  note: Note | null,
): { readonly state: Open; readonly commands: ReadonlyArray<EditorCommand> } {
  const theirs = note?.blocks ?? [];
  if (sameNote(from, theirs)) return { state: { ...state, base: note }, commands: [] };
  const { blocks, keptBoth } = merge(from, state.text, theirs);
  return {
    state: { ...state, base: note, text: blocks },
    commands: keptBoth ? [{ _tag: "TellKeptBoth" }] : [],
  };
}

function changedElsewhere(state: Open, note: Note | null): Next {
  const isKnown =
    note === null
      ? isBlank(stored(state))
      : state.base !== null && includes(state.base.version, note.version);
  if (isKnown) return [state];
  const next = rebased(state, stored(state), note);
  const [after, commands = []] = saveIfNeeded(next.state);
  return [after, [...next.commands, ...commands]];
}
