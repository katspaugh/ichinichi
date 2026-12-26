import { useActor, useService } from "../../platform/runtime";
import type { Notes } from "./machine";
import { Calendar } from "./service";

const none: Notes = new Map();

/** Days with a note. Empty until they have been read. */
export function useNotes(): Notes {
  const [state] = useActor(useService(Calendar));
  return state._tag === "Failed" ? none : state.notes;
}
