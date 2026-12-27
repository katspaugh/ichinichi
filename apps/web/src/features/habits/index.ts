import { Layer } from "effect";
import type { Feature } from "../../ui/feature";
import { Search } from "../search";
import { HabitChips, HabitSettings, Streaks } from "./HabitViews";
import { Habits } from "./service";
import { useHabitMarks } from "./useDayTypes";

export { carryHabits } from "./carry";

export const habits: Feature = {
  name: "habits",
  // The same search as that of its own feature: a layer is built once in an app.
  layer: Layer.merge(Habits.layer, Search.layer),
  SettingsSection: HabitSettings,
  useMarks: useHabitMarks,
  DayHeader: Streaks,
  DayExtra: HabitChips,
};
