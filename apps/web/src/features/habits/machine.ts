import type { Command, Machine } from "@ichinichi/machine";
import { isHabitName } from "./habits";

type Names = ReadonlyArray<string>;

/** Habits are section types that the user has pinned, in the order of pinning. */
export type HabitsState =
  | {
      readonly _tag: "Reading";
      readonly pinned: Names;
      /** What the user switched before the stored list was known. */
      readonly toggled: Names;
    }
  | { readonly _tag: "Ready"; readonly pinned: Names };

export type HabitsEvent =
  /** What is stored. Empty if there is nothing, or nothing that can be read. */
  | { readonly _tag: "Known"; readonly pinned: Names }
  | { readonly _tag: "Toggled"; readonly type: string }
  /** Another tab has stored a list. */
  | { readonly _tag: "ChangedElsewhere" }
  /** A bug stopped a command. */
  | { readonly _tag: "Crashed" };

export type HabitsCommand = Command &
  ({ readonly _tag: "Read" } | { readonly _tag: "Store"; readonly pinned: Names });

const read: HabitsCommand = { _tag: "Read", key: "read" };
const store = (pinned: Names): HabitsCommand => ({ _tag: "Store", key: "store", pinned });

const toggle = (pinned: Names, type: string): Names =>
  pinned.includes(type) ? pinned.filter((other) => other !== type) : [...pinned, type];

export const machine: Machine<HabitsState, HabitsEvent, HabitsCommand> = {
  initial: [{ _tag: "Reading", pinned: [], toggled: [] }, [read]],
  transition: (state, event) => {
    switch (event._tag) {
      case "Known": {
        const known: Names = [...new Set(event.pinned.filter(isHabitName))];
        const toggled = state._tag === "Reading" ? state.toggled : [];
        const pinned = toggled.reduce(toggle, known);
        return [{ _tag: "Ready", pinned }, toggled.length > 0 ? [store(pinned)] : []];
      }
      case "Toggled": {
        const { type } = event;
        if (!isHabitName(type)) return [state];
        if (state._tag === "Reading") return [{ ...state, toggled: [...state.toggled, type] }];
        const pinned = toggle(state.pinned, type);
        return [{ _tag: "Ready", pinned }, [store(pinned)]];
      }
      case "ChangedElsewhere":
        if (state._tag === "Reading") return [state, [read]];
        return [{ _tag: "Reading", pinned: state.pinned, toggled: [] }, [read]];
      case "Crashed":
        // What is on screen stays. Asking again would only crash again.
        return [state];
    }
  },
};
