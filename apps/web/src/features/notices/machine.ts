import type { StoreError } from "@ichinichi/contracts";
import type { Day } from "@ichinichi/core";
import type { JournalError } from "@ichinichi/journal";
import type { Machine } from "@ichinichi/machine";
import type { Crashed } from "../../platform/crashed";
import type { UnreadableImage } from "../../platform/pictures";
import { explain } from "../../ui/problems";

/** `DayClosed`: the day can only be read. `DayNotOpen`: its note is not on the screen yet. */
export type ImageError =
  | UnreadableImage
  | StoreError
  | Crashed
  | { readonly _tag: "DayClosed" | "DayNotOpen" };

interface NotAdded {
  readonly name: string;
  readonly error: ImageError;
}

export interface NoticesState {
  /** Days where two devices changed the same place, and both versions were kept. */
  readonly keptBoth: ReadonlyArray<Day>;
  readonly problem: JournalError | null;
  /** Files that are not in a note, although the user added them. */
  readonly notAdded: ReadonlyArray<NotAdded>;
  /** Days whose latest text is not stored. The editors keep trying. */
  readonly notSaved: ReadonlyMap<Day, JournalError | Crashed>;
}

export type NoticesEvent =
  | { readonly _tag: "KeptBoth"; readonly day: Day }
  | { readonly _tag: "Problem"; readonly error: JournalError }
  | ({ readonly _tag: "ImageNotAdded" } & NotAdded)
  /** The user has read about the images. Other messages may wait behind that one. */
  | { readonly _tag: "ImagesDismissed" }
  | { readonly _tag: "SaveFailed"; readonly day: Day; readonly error: JournalError | Crashed }
  /** Nothing of this day is unsaved any more. */
  | { readonly _tag: "Saved"; readonly day: Day }
  | { readonly _tag: "Dismissed" };

/** One sentence for each reason, with all the files that it is true for. */
export function byReason(notAdded: ReadonlyArray<NotAdded>): string[] {
  const names = new Map<string, string[]>();
  for (const { name, error } of notAdded) {
    const reason = explain(error);
    names.set(reason, [...(names.get(reason) ?? []), `“${name}”`]);
  }
  return [...names].map(([reason, files]) => `Not added: ${files.join(", ")}. ${reason}`);
}

const nothing: NoticesState = {
  keptBoth: [],
  problem: null,
  notAdded: [],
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
        const { name, error } = event;
        return [{ ...state, notAdded: [...state.notAdded, { name, error }] }];
      }
      case "ImagesDismissed":
        return [{ ...state, notAdded: [] }];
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
