import type { OpenError, StoreDamaged, StoreFull } from "@ichinichi/contracts";
import type { Command, Machine, Step } from "@ichinichi/machine";
import type { Crashed } from "../../platform/crashed";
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
  | {
      readonly _tag: "Ready";
      readonly pinned: Names;
      /** Why the list on the device is not this one. */
      readonly error: StoreFull | Crashed | null;
    }
  /** Something is stored that cannot be read. It is kept until the user decides. */
  | {
      readonly _tag: "Failed";
      readonly pinned: Names;
      readonly toggled: Names;
      readonly error: OpenError | StoreDamaged | Crashed;
    };

type Failed = Extract<HabitsState, { readonly _tag: "Failed" }>;
type Ready = Extract<HabitsState, { readonly _tag: "Ready" }>;

export type HabitsEvent =
  /** What is stored. Empty if there is nothing. */
  | { readonly _tag: "Known"; readonly pinned: Names }
  | { readonly _tag: "ReadFailed"; readonly error: Failed["error"] }
  | { readonly _tag: "Toggled"; readonly type: string }
  | { readonly _tag: "StoreFailed"; readonly error: NonNullable<Ready["error"]> }
  /** Reads or stores again, whichever has failed. */
  | { readonly _tag: "Retry" }
  /** The user gives up the list that cannot be read. */
  | { readonly _tag: "StartedOver" }
  /** Another tab has stored a list. */
  | { readonly _tag: "ChangedElsewhere" };

export type HabitsCommand = Command &
  ({ readonly _tag: "Read" } | { readonly _tag: "Store"; readonly pinned: Names });

type Next = Step<HabitsState, HabitsCommand>;

const read: HabitsCommand = { _tag: "Read", key: "read" };
const reading = (pinned: Names, toggled: Names): Next => [
  { _tag: "Reading", pinned, toggled },
  [read],
];
const stored = (pinned: Names): Next => [
  { _tag: "Ready", pinned, error: null },
  [{ _tag: "Store", key: "store", pinned }],
];

const toggle = (pinned: Names, type: string): Names =>
  pinned.includes(type) ? pinned.filter((other) => other !== type) : [...pinned, type];

export const machine: Machine<HabitsState, HabitsEvent, HabitsCommand> = {
  initial: reading([], []),
  transition: (state, event) => {
    switch (event._tag) {
      case "Known": {
        const known: Names = [...new Set(event.pinned.filter(isHabitName))];
        const toggled = state._tag === "Reading" ? state.toggled : [];
        if (toggled.length > 0) return stored(toggled.reduce(toggle, known));
        return [{ _tag: "Ready", pinned: known, error: null }];
      }
      case "ReadFailed":
        if (state._tag !== "Reading") return [state];
        return [{ ...state, _tag: "Failed", error: event.error }];
      case "Toggled": {
        const { type } = event;
        if (!isHabitName(type) || state._tag === "Failed") return [state];
        if (state._tag === "Reading") return [{ ...state, toggled: [...state.toggled, type] }];
        return stored(toggle(state.pinned, type));
      }
      case "StoreFailed":
        return state._tag === "Ready" ? [{ ...state, error: event.error }] : [state];
      case "Retry":
        if (state._tag === "Failed") return reading(state.pinned, state.toggled);
        return state._tag === "Ready" && state.error ? stored(state.pinned) : [state];
      case "StartedOver":
        return state._tag === "Failed" ? stored(state.toggled.reduce(toggle, [])) : [state];
      case "ChangedElsewhere":
        return reading(state.pinned, state._tag === "Ready" ? [] : state.toggled);
    }
  },
};
