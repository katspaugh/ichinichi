import { useActor, useService } from "../../platform/runtime";
import type { MarksFor } from "../../ui/feature";
import { Calendar } from "../calendar";
import { marksOf, type DayTypes } from "./habits";
import { Habits } from "./service";

const none: DayTypes = new Map();

/** What was done on each day. Follows the notes. */
export function useDayTypes(): DayTypes {
  const [state] = useActor(useService(Calendar));
  return state._tag === "Failed" ? none : state.notes;
}

export function useHabitMarks(): MarksFor {
  const [{ pinned }] = useActor(useService(Habits));
  return (_, types) => marksOf(pinned, types);
}
