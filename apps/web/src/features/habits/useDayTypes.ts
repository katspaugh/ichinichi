import { useActor, useActorPart, useService } from "../../platform/runtime";
import type { MarksFor } from "../../ui/feature";
import { AutoTags, tagsOf } from "../autotags";
import { Calendar } from "../calendar";
import { marksOf, withTags, type DayTypes } from "./habits";
import { Habits } from "./service";

const none: DayTypes = new Map();

/** What was done on each day, by section types and by what the model has found. */
export function useDayTypes(): DayTypes {
  const [state] = useActor(useService(Calendar));
  const tags = useActorPart(useService(AutoTags), tagsOf);
  return withTags(state._tag === "Failed" ? none : state.notes, tags);
}

export function useHabitMarks(): MarksFor {
  const [{ pinned }] = useActor(useService(Habits));
  const tags = useActorPart(useService(AutoTags), tagsOf);
  return (day, types) => marksOf(pinned, [...types, ...(tags.get(day) ?? [])]);
}
