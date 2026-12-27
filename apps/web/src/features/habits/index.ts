import { Layer } from "effect";
import type { Feature } from "../../ui/feature";
import { AutoTags } from "../autotags";
import { Search } from "../search";
import { HabitChips, HabitSettings, Streaks } from "./HabitViews";
import { Habits } from "./service";
import { useHabitMarks } from "./useDayTypes";

export { carryHabits } from "./carry";

export const habits: Feature = {
  name: "habits",
  // The same ones as in their own features: a layer is built once in an app.
  layer: Layer.mergeAll(Habits.layer, Search.layer, AutoTags.layer),
  SettingsSection: HabitSettings,
  useMarks: useHabitMarks,
  DayHeader: Streaks,
  DayExtra: HabitChips,
};
