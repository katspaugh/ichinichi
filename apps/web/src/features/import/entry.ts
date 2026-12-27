import type { Traces } from "@ichinichi/legacy-import";
import type { Machine, Step } from "@ichinichi/machine";
import type { Mark } from "./machine";

/** Whether the settings offer to copy earlier notes: only where that may bring something. */
export type EntryState =
  | { readonly _tag: "Shown" }
  | { readonly _tag: "Hidden" }
  /** It depends on what the previous app left in this browser. */
  | { readonly _tag: "Unsure"; readonly mark: "DeviceCopied" | null };

export type EntryEvent =
  /** The settings are on screen. Before that nobody needs to know. */
  | { readonly _tag: "Visited" }
  | { readonly _tag: "TracesFound"; readonly traces: Traces | null }
  | { readonly _tag: "Marked"; readonly mark: Mark };

export type EntryCommand = { readonly _tag: "FindTraces"; readonly key: "find" };

function given(mark: Mark): EntryState {
  switch (mark) {
    case "Copied":
      return { _tag: "Hidden" };
    case "Begun":
    case "Settled":
      return { _tag: "Shown" };
    default:
      return { _tag: "Unsure", mark };
  }
}

export const entryMachine = (mark: Mark): Machine<EntryState, EntryEvent, EntryCommand> => ({
  initial: [given(mark)],
  transition(state, event): Step<EntryState, EntryCommand> {
    switch (event._tag) {
      case "Marked":
        return [given(event.mark)];
      case "Visited":
        return state._tag === "Unsure" ? [state, [{ _tag: "FindTraces", key: "find" }]] : [state];
      case "TracesFound": {
        if (state._tag !== "Unsure") return [state];
        const { traces } = event;
        // The notes of an account may be on the old server only.
        const hasMore = state.mark === "DeviceCopied" ? traces?.hasSignedIn : traces !== null;
        return [{ _tag: hasMore ? "Shown" : "Hidden" }];
      }
    }
  },
});
