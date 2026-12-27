import type { StoreError } from "@ichinichi/contracts";
import type { Command, Machine } from "@ichinichi/machine";
import type { Crashed } from "../../platform/crashed";
import type { Missing } from "./collect";

export type ExportState =
  | { readonly _tag: "Idle" }
  | { readonly _tag: "Running" }
  | {
      readonly _tag: "Done";
      /** How many notes the archive has. Without any there is none. */
      readonly notes: number;
      readonly missing: ReadonlyArray<Missing>;
      /** The button still says how it went. */
      readonly isFresh: boolean;
    }
  | { readonly _tag: "Failed"; readonly error: StoreError | Crashed };

export type ExportEvent =
  | { readonly _tag: "Asked" }
  | {
      readonly _tag: "Exported";
      readonly notes: number;
      readonly missing: ReadonlyArray<Missing>;
    }
  | { readonly _tag: "Failed"; readonly error: StoreError | Crashed }
  | { readonly _tag: "ResetDue" };

export type ExportCommand = Command & { readonly _tag: "Export" | "ResetLater" };

export const machine: Machine<ExportState, ExportEvent, ExportCommand> = {
  initial: [{ _tag: "Idle" }],
  transition: (state, event) => {
    switch (event._tag) {
      case "Asked":
        return state._tag === "Running" ? [state] : [{ _tag: "Running" }, [{ _tag: "Export" }]];
      case "Exported": {
        const { notes, missing } = event;
        return [
          { _tag: "Done", notes, missing, isFresh: true },
          [{ _tag: "ResetLater", key: "reset" }],
        ];
      }
      case "Failed":
        return [{ _tag: "Failed", error: event.error }];
      case "ResetDue":
        if (state._tag !== "Done") return [state];
        // What is missing stays on screen, or the user might not see it.
        return [state.missing.length > 0 ? { ...state, isFresh: false } : { _tag: "Idle" }];
    }
  },
};

export function buttonLabel(state: ExportState): string {
  switch (state._tag) {
    case "Running":
      return "Exporting...";
    case "Failed":
      return "Export failed";
    case "Done":
      if (!state.isFresh) return "Export as Markdown";
      return state.notes > 0 ? "Exported!" : "No notes to export";
    case "Idle":
      return "Export as Markdown";
  }
}
