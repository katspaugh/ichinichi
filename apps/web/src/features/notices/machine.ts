import type { Day } from "@ichinichi/core";
import type { JournalError } from "@ichinichi/journal";
import type { Machine } from "@ichinichi/machine";

export interface NoticesState {
  /** Days where two devices changed the same place, and both versions were kept. */
  readonly keptBoth: ReadonlyArray<Day>;
  readonly problem: JournalError | null;
}

export type NoticesEvent =
  | { readonly _tag: "KeptBoth"; readonly day: Day }
  | { readonly _tag: "Problem"; readonly error: JournalError }
  | { readonly _tag: "Dismissed" };

const nothing: NoticesState = { keptBoth: [], problem: null };

export const machine: Machine<NoticesState, NoticesEvent, never> = {
  initial: [nothing],
  transition: (state, event) => {
    switch (event._tag) {
      case "KeptBoth":
        if (state.keptBoth.includes(event.day)) return [state];
        return [{ ...state, keptBoth: [...state.keptBoth, event.day] }];
      case "Problem":
        return [{ ...state, problem: event.error }];
      case "Dismissed":
        return [nothing];
    }
  },
};
