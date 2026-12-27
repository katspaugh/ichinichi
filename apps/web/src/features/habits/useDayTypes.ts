import { useActor, useService } from "../../platform/runtime";
import type { MarksFor } from "../../ui/feature";
import { AutoTags, tagsOf } from "../autotags";
import { Calendar } from "../calendar";
import { marksOf, withTags, type DayTypes } from "./habits";
import { Habits } from "./service";

const none: DayTypes = new Map();

/** What was done on each day, by section types and by what the model has found. */
export function useDayTypes(): DayTypes {
  const [state] = useActor(useService(Calendar));
  const [tags] = useActor(useService(AutoTags));
  return withTags(state._tag === "Failed" ? none : state.notes, tagsOf(tags));
}

export function useHabitMarks(): MarksFor {
  const [{ pinned }] = useActor(useService(Habits));
  const [state] = useActor(useService(AutoTags));
  const tags = tagsOf(state);
  return (day, types) => marksOf(pinned, [...types, ...(tags.get(day) ?? [])]);
}
