import type { StoreError } from "@ichinichi/contracts";
import type { Day } from "@ichinichi/core";
import type { JournalError } from "@ichinichi/journal";
import type { Machine } from "@ichinichi/machine";
import type { Crashed } from "../../platform/crashed";
import type { UnreadableImage } from "../../platform/pictures";

/** `DayClosed`: the day can only be read. `DayNotOpen`: its note is not on the screen yet. */
export type ImageError =
  | UnreadableImage
  | StoreError
  | Crashed
  | { readonly _tag: "DayClosed" | "DayNotOpen" };

export interface NoticesState {
  /** Days where two devices changed the same place, and both versions were kept. */
  readonly keptBoth: ReadonlyArray<Day>;
  readonly problem: JournalError | null;
  /** Files that are not in a note, although the user added them, and why the last is not. */
  readonly notAdded: { readonly names: ReadonlyArray<string>; readonly error: ImageError } | null;
  /** Days whose latest text is not stored. The editors keep trying. */
  readonly notSaved: ReadonlyMap<Day, JournalError | Crashed>;
}

export type NoticesEvent =
  | { readonly _tag: "KeptBoth"; readonly day: Day }
  | { readonly _tag: "Problem"; readonly error: JournalError }
  | { readonly _tag: "ImageNotAdded"; readonly name: string; readonly error: ImageError }
  | { readonly _tag: "SaveFailed"; readonly day: Day; readonly error: JournalError | Crashed }
  /** Nothing of this day is unsaved any more. */
  | { readonly _tag: "Saved"; readonly day: Day }
  | { readonly _tag: "Dismissed" };

const nothing: NoticesState = {
  keptBoth: [],
  problem: null,
  notAdded: null,
  notSaved: new Map(),
};

export const machine: Machine<NoticesState, NoticesEvent, never> = {
  initial: [nothing],
  transition: (state, event) => {
    switch (event._tag) {
      case "KeptBoth":
        if (state.keptBoth.includes(event.day)) return [state];
        return [{ ...state, keptBoth: [...state.keptBoth, event.day] }];
      case "Problem":
        return [{ ...state, problem: event.error }];
      case "ImageNotAdded": {
        const names = [...(state.notAdded?.names ?? []), event.name];
        return [{ ...state, notAdded: { names, error: event.error } }];
      }
      case "SaveFailed":
        return [{ ...state, notSaved: new Map(state.notSaved).set(event.day, event.error) }];
      case "Saved":
        return [
          { ...state, notSaved: new Map([...state.notSaved].filter(([day]) => day !== event.day)) },
        ];
      // Text that is not saved can still be lost, so that message stays.
      case "Dismissed":
        return [{ ...nothing, notSaved: state.notSaved }];
    }
  },
};
