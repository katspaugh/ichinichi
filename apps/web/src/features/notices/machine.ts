import type { Day } from "@ichinichi/core";
import type { JournalError } from "@ichinichi/journal";
import type { Machine } from "@ichinichi/machine";
import type { Crashed } from "../../platform/crashed";

export interface NoticesState {
  /** Days where two devices changed the same place, and both versions were kept. */
  readonly keptBoth: ReadonlyArray<Day>;
  readonly problem: JournalError | null;
  /** Days whose latest text is not stored. The editors keep trying. */
  readonly notSaved: ReadonlyMap<Day, JournalError | Crashed>;
}

export type NoticesEvent =
  | { readonly _tag: "KeptBoth"; readonly day: Day }
  | { readonly _tag: "Problem"; readonly error: JournalError }
  | { readonly _tag: "SaveFailed"; readonly day: Day; readonly error: JournalError | Crashed }
  /** Nothing of this day is unsaved any more. */
  | { readonly _tag: "Saved"; readonly day: Day }
  | { readonly _tag: "Dismissed" };

const nothing: NoticesState = { keptBoth: [], problem: null, notSaved: new Map() };

export const machine: Machine<NoticesState, NoticesEvent, never> = {
  initial: [nothing],
  transition: (state, event) => {
    switch (event._tag) {
      case "KeptBoth":
        if (state.keptBoth.includes(event.day)) return [state];
        return [{ ...state, keptBoth: [...state.keptBoth, event.day] }];
      case "Problem":
        return [{ ...state, problem: event.error }];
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
