import type { Machine } from "@ichinichi/machine";

/** `Ready`: a new version is downloaded and waits until the user agrees. */
export type UpdatesState = { readonly _tag: "Current" | "Ready" | "Updating" };

export type UpdatesEvent = { readonly _tag: "Found" | "Postponed" | "Accepted" | "Failed" };

export type UpdatesCommand = { readonly _tag: "Activate" };

export const machine: Machine<UpdatesState, UpdatesEvent, UpdatesCommand> = {
  initial: [{ _tag: "Current" }],
  transition: (state, event) => {
    switch (event._tag) {
      case "Found":
        return [{ _tag: "Ready" }];
      case "Postponed":
        return [state._tag === "Ready" ? { _tag: "Current" } : state];
      case "Accepted":
        return state._tag === "Ready" ? [{ _tag: "Updating" }, [{ _tag: "Activate" }]] : [state];
      case "Failed":
        return [state._tag === "Updating" ? { _tag: "Ready" } : state];
    }
  },
};
