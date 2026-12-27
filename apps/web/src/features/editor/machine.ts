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
import type { Unsaved } from "./lastWords";

export type EditorError = JournalError | Crashed;

export type Save =
  | { readonly _tag: "Idle" }
  /** `changed`: the stored note changed meanwhile, so read it afterwards. */
  | { readonly _tag: "Saving"; readonly sent: Blocks; readonly attempts: number; readonly changed: boolean }
  | { readonly _tag: "Failed"; readonly error: EditorError; readonly attempts: number };

export interface Open {
  readonly _tag: "Open";
  readonly day: Day;
  /** The date that decides the layout. */
  readonly today: Day;
  /** The date by now, if it changed while the user was writing. */
  readonly nextToday: Day | null;
  /** The user is in the middle of writing, so the layout must not change. */
  readonly isWriting: boolean;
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

/** A block of a region. Its text or its position may have changed since. */
export interface Place {
  readonly index: number;
  readonly block: string;
}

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
  /** Images that are stored by now. `place` is where the caret was when they were chosen. */
  | {
      readonly _tag: "ImagesAdded";
      readonly region: Region;
      readonly place: Place | null;
      readonly images: Blocks;
    }
  /** The user finished the new entry, or has not written anything for a while. */
  | { readonly _tag: "EntryFinished" }
  /** The caret left a text. */
  | { readonly _tag: "CaretLeft" }
  | { readonly _tag: "EntryRemoved"; readonly id: string }
  /** The day comes on screen, maybe again. */
  | { readonly _tag: "Entered" }
  /** The day is no longer on screen. */
  | { readonly _tag: "Left" }
  | { readonly _tag: "Saved"; readonly note: Note }
  | { readonly _tag: "SaveFailed"; readonly error: EditorError }
  | { readonly _tag: "RetryDue" }
  | { readonly _tag: "Retry" }
  /** Someone waits until everything is stored. `answer` is called once all earlier
      events are taken in and a save has started, if there is anything to save. */
  | { readonly _tag: "StoreNow"; readonly answer: () => void }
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
    | { readonly _tag: "Answer"; readonly answer: () => void }
    /** A failed save, or null once there is nothing unsaved any more. */
    | { readonly _tag: "TellSave"; readonly error: EditorError | null }
  );

type Next = Step<EditorState, EditorCommand>;
type NextOpen = Step<Open, EditorCommand>;

const read = (epoch: number): EditorCommand => ({ _tag: "Read", key: "read", epoch });
const saveIsFine: EditorCommand = { _tag: "TellSave", error: null };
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
  if (state.day === state.today) return "entries";
  return canEdit(state.day, { today: state.today, isEmpty: state.wasEmpty }) ? "page" : "closed";
}

const same = (a: Blocks, b: Blocks) =>
  a === b || (a.length === b.length && a.every((block, i) => block === b[i]));

/** Whether storing `a` gives the same note as storing `b`. */
const sameNote = (a: Blocks, b: Blocks) => same(a, b) || (isBlank(a) && isBlank(b));

const stored = (state: Open): Blocks => state.base?.blocks ?? [];

/** Whether closing the page now would lose something. */
export const isUnsaved = (state: EditorState): state is Open =>
  state._tag === "Open" && (state.save._tag !== "Idle" || !sameNote(state.text, stored(state)));

/** The text that is not stored yet. */
export const unsavedOf = (state: EditorState): Unsaved[] =>
  isUnsaved(state)
    ? [
        {
          day: state.day,
          blocks: state.text,
          base: state.base,
          sent: state.save._tag === "Saving" ? state.save.sent : null,
        },
      ]
    : [];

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
          nextToday: null,
          isWriting: false,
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
    case "StoreNow":
      return [state, [{ _tag: "Answer", answer: event.answer }]];
    default:
      return [state];
  }
}

function whileOpen(state: Open, event: EditorEvent): Next {
  const { save } = state;
  switch (event._tag) {
    case "Edited": {
      const [next, commands = []] = edited(state, event);
      if (same(next.text, state.text)) return [next, commands];
      return [{ ...next, isWriting: true }, [...commands, finishLater]];
    }
    case "ImagesAdded": {
      const { region, place, images } = event;
      if (region._tag === "Note") {
        return saveIfNeeded({ ...state, text: withImages(state.text, place, images) });
      }
      const id = region._tag === "Entry" ? region.id : state.composer;
      if (id !== null) {
        const blocks = withImages(blocksOf(state.text, id), place, images);
        return saveIfNeeded({ ...state, text: withEntry(state.text, id, blocks) });
      }
      if (region._tag !== "Composer") return [state];
      const [next, commands = []] = begun(state, region.rule, withImages([], place, images));
      return [next, [...commands, finishLater]];
    }
    case "EntryFinished":
      return [
        settled({
          ...state,
          isWriting: false,
          composer: null,
          finished: state.composer ?? state.finished,
        }),
      ];
    case "CaretLeft":
      return [settled({ ...state, isWriting: false })];
    case "EntryRemoved":
      return saveIfNeeded({ ...state, text: withoutEntry(state.text, event.id) });
    case "Entered":
      return [settled({ ...state, wasEmpty: isBlank(state.text) })];
    case "Left": {
      // A closed day is only looked at, and that must not change it.
      const text = modeOf(state) === "closed" ? state.text : withoutBlankEntries(state.text);
      const left = { ...state, isWriting: false, composer: null, finished: null };
      return saveIfNeeded(
        settled({
          ...left,
          text: same(text, state.text) ? state.text : text,
          wasEmpty: isBlank(text),
        }),
      );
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
      const told = save.attempts > 0 ? [...next.commands, saveIsFine] : next.commands;
      const [after, commands = []] = saveIfNeeded({
        ...next.state,
        save: { _tag: "Idle" },
        epoch: state.epoch + 1,
      });
      if (!save.changed) return [after, [...told, ...commands]];
      if (after.save._tag === "Saving") {
        return [
          { ...after, save: { ...after.save, changed: true } },
          [...told, ...commands],
        ];
      }
      return [after, [...told, ...commands, read(state.epoch + 1)]];
    }
    case "SaveFailed": {
      if (save._tag !== "Saving") return [state];
      const attempts = save.attempts + 1;
      const seconds = Math.min(60, 2 ** attempts);
      const { error } = event;
      return [
        { ...state, save: { _tag: "Failed", error, attempts } },
        [
          { _tag: "TellSave", error },
          ...(passing.has(error._tag)
            ? [{ _tag: "RetryLater", key: "retry", seconds } as const]
            : []),
        ],
      ];
    }
    case "RetryDue":
    case "Retry":
      return save._tag === "Failed" ? saveIfNeeded(state) : [state];
    case "StoreNow": {
      const [next, commands = []] = saveIfNeeded(state);
      return [next, [...commands, { _tag: "Answer", answer: event.answer }]];
    }

    // The text on screen is still the last known one. A save will report trouble.
    case "ReadFailed":
      return [state];
    case "DayPassed":
      return [settled({ ...state, nextToday: event.today })];
  }
}

/** Takes over a new date, unless that would interrupt the user's writing. */
function settled(state: Open): Open {
  const { nextToday: today } = state;
  if (today === null || state.isWriting || state.composer !== null) return state;
  if (today === state.today) return { ...state, nextToday: null };
  // Only an older day that is being filled in stays open because it was empty.
  const isRecent = canEdit(state.day, { today: state.today, isEmpty: false });
  const wasEmpty = isRecent ? isBlank(state.text) : state.wasEmpty;
  return { ...state, today, nextToday: null, wasEmpty };
}

/** Edits are taken in any layout: one that arrives late is still the user's writing. */
function edited(state: Open, event: Extract<EditorEvent, { _tag: "Edited" }>): NextOpen {
  const { region, before, after } = event;
  // `text` may have changed since the screen showed `before`.
  const current =
    region._tag === "Note"
      ? state.text
      : blocksOf(state.text, region._tag === "Entry" ? region.id : (openEntry(state, before) ?? ""));
  if (same(current, before)) return applied(state, event, after);
  const { blocks, keptBoth } = merge(before, after, current);
  const [next, commands = []] = applied(state, event, blocks);
  return [next, keptBoth ? [...commands, { _tag: "TellKeptBoth" }] : commands];
}

/** The entry that typing in the box belongs to, if it was begun. */
const openEntry = (state: Open, before: Blocks) =>
  state.composer ?? (isBlank(before) ? null : state.finished);

/** Puts `blocks` in the place of what the region had. */
function applied(
  state: Open,
  { region, before, seq }: Extract<EditorEvent, { _tag: "Edited" }>,
  blocks: Blocks,
): NextOpen {
  if (region._tag === "Note") {
    return saveIfNeeded({ ...state, seen: seq, text: blocks });
  }
  if (region._tag === "Entry") {
    const text = withEntry(state.text, region.id, blocks);
    return saveIfNeeded({ ...state, seen: seq, text });
  }

  const open = openEntry(state, before);
  if (open === null) {
    const now = { ...state, seen: seq };
    return isBlank(blocks) ? [now] : begun(now, region.rule, blocks);
  }
  const isEmptied = state.composer !== null && isBlank(blocks);
  return saveIfNeeded({
    ...state,
    seen: seq,
    text: isEmptied ? withoutEntry(state.text, open) : withEntry(state.text, open, blocks),
    composer: isEmptied ? null : state.composer,
  });
}

/** Starts a new entry, which stays in the box until it is finished. */
const begun = (state: Open, rule: string, blocks: Blocks): NextOpen =>
  saveIfNeeded({
    ...state,
    text: [...state.text, rule, ...blocks],
    composer: newId(state.text, rule),
  });

/** Puts images after the line at `place`, or else at the end. There is always a line after them. */
function withImages(blocks: Blocks, place: Place | null, images: Blocks): Blocks {
  const distance = (index: number) => Math.abs(index - (place?.index ?? 0));
  const same = blocks.flatMap((block, index) => (block === place?.block ? [index] : []));
  const [nearest = Math.min(place?.index ?? blocks.length, blocks.length - 1)] = same.sort(
    (a, b) => distance(a) - distance(b),
  );
  // An empty line is where the user goes on, so it stays below.
  const at = nearest >= 0 && isBlank([blocks[nearest]]) ? nearest : nearest + 1;
  const after = blocks.slice(at);
  return [...blocks.slice(0, at), ...images, ...(after.length > 0 ? after : ["<div><br></div>"])];
}

/** Starts a save if there is something to store and none is running. */
function saveIfNeeded(state: Open): NextOpen {
  if (state.save._tag === "Saving") return [state];
  if (sameNote(state.text, stored(state))) {
    if (state.save._tag === "Idle") return [state];
    return [{ ...state, save: { _tag: "Idle" } }, [saveIsFine]];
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
  // The user changed nothing, so there is nothing to merge. An empty line that is left on
  // a cleared page would become part of the note.
  if (sameNote(state.text, from)) return { state: { ...state, base: note, text: theirs }, commands: [] };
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
