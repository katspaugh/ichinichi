import type { Day } from "@ichinichi/core";
import type { JournalError } from "@ichinichi/journal";
import type { Command, Machine } from "@ichinichi/machine";
import type { Crashed } from "../../platform/crashed";

type Blocks = ReadonlyArray<string>;

export type RestoreError = JournalError | Crashed;

export type DeletedState =
  /** No day is open. */
  | { readonly _tag: "Away" }
  /** The day's note was not deleted, or that is not known yet. */
  | { readonly _tag: "Nothing"; readonly day: Day }
  /** `blocks` is the deleted text. The journal forgets it as soon as there is new text. */
  | { readonly _tag: "Deleted" | "Restoring"; readonly day: Day; readonly blocks: Blocks }
  | {
      readonly _tag: "NotRestored";
      readonly day: Day;
      readonly blocks: Blocks;
      readonly error: RestoreError;
    };

export type DeletedEvent =
  | { readonly _tag: "DayShown"; readonly day: Day }
  | { readonly _tag: "DayLeft"; readonly day: Day }
  /** The stored note changed, here or elsewhere. */
  | { readonly _tag: "Changed"; readonly day: Day }
  | { readonly _tag: "Woke" }
  /** `blocks` is null if the day has a note, or never had one. */
  | { readonly _tag: "Looked"; readonly day: Day; readonly blocks: Blocks | null }
  | { readonly _tag: "RestoreAsked" }
  | { readonly _tag: "Restored"; readonly day: Day }
  | { readonly _tag: "RestoreFailed"; readonly day: Day; readonly error: RestoreError };

export type DeletedCommand = Command &
  (
    | { readonly _tag: "Look"; readonly day: Day }
    /** Has no key, so nothing ever cancels it. */
    | { readonly _tag: "Restore"; readonly day: Day; readonly blocks: Blocks }
  );

const sameBlocks = (a: Blocks, b: Blocks) =>
  a.length === b.length && a.every((block, index) => block === b[index]);

const look = (day: Day): DeletedCommand => ({ _tag: "Look", key: "look", day });

/** Whether the note of the open day was deleted, and bringing it back. */
export const machine: Machine<DeletedState, DeletedEvent, DeletedCommand> = {
  initial: [{ _tag: "Away" }],
  transition: (state, event) => {
    if (event._tag === "DayShown") {
      return [{ _tag: "Nothing", day: event.day }, [look(event.day)]];
    }
    if (state._tag === "Away") return [state];
    const { day } = state;
    // Answers and news about another day come too late, or do not matter here.
    if ("day" in event && event.day !== day) return [state];
    switch (event._tag) {
      case "DayLeft":
        return [{ _tag: "Away" }];
      case "Changed":
      case "Woke":
        return [state, [look(day)]];
      case "Looked":
        // News waits until restoring is done. It looks again then.
        if (state._tag === "Restoring") return [state];
        if (state._tag === "NotRestored") {
          // With new text in the journal, this is the last copy of the deleted one.
          // Once that new text is deleted too, it is the one to bring back.
          const isNewer = event.blocks && !sameBlocks(event.blocks, state.blocks);
          if (!isNewer) return [state];
        }
        return [
          event.blocks ? { _tag: "Deleted", day, blocks: event.blocks } : { _tag: "Nothing", day },
        ];
      case "RestoreAsked":
        if (state._tag !== "Deleted" && state._tag !== "NotRestored") return [state];
        return [
          { _tag: "Restoring", day, blocks: state.blocks },
          [{ _tag: "Restore", day, blocks: state.blocks }],
        ];
      case "Restored":
        // Looks again, because it may have been deleted once more.
        return [{ _tag: "Nothing", day }, [look(day)]];
      case "RestoreFailed":
        if (state._tag !== "Restoring") return [state];
        return [{ ...state, _tag: "NotRestored", error: event.error }, [look(day)]];
    }
  },
};
