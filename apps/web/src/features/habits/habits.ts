import { previousDay, sectionTypes, type Day } from "@ichinichi/core";
import type { DayMark } from "../../ui/feature";

/** The section types of each day that has a note. */
export type DayTypes = ReadonlyMap<Day, ReadonlyArray<string>>;

/** More dots than this in one cell of the calendar cannot be told apart. */
export const MAX_DOTS = 3;

/** Whether a section (`+run`) can have this name. Notes decide what a name is. */
export const isHabitName = (name: string) =>
  sectionTypes([`<div data-section-type="${name}">`]).includes(name);

const hues = [0, 1, 2, 3, 4, 5, 6, 7] as const;

/** The colour of a section type, the same as that of its headers in notes. */
export function hueOf(type: string): DayMark["hue"] {
  let hash = 0;
  for (let i = 0; i < type.length; i++) hash = ((hash << 5) - hash + type.charCodeAt(i)) | 0;
  const degrees = ((hash % 360) + 360) % 360;
  return hues[Math.floor((degrees / 360) * hues.length)];
}

/**
 * How many days in a row have the habit. A streak lasts until the day is over on
 * which it would have to go on, so today may still be missing.
 */
export function streakOf(days: DayTypes, type: string, today: Day): number {
  const isDone = (day: Day | null): day is Day => day !== null && !!days.get(day)?.includes(type);
  let streak = 0;
  let day = isDone(today) ? today : previousDay(today);
  while (isDone(day)) {
    streak++;
    day = previousDay(day);
  }
  return streak;
}

export interface TypeCount {
  readonly type: string;
  readonly days: number;
}

/** On how many days each type appears, the most frequent first. Has all of `pinned`. */
export function dayCounts(days: DayTypes, pinned: ReadonlyArray<string>): TypeCount[] {
  const counts = new Map(pinned.map((type) => [type, 0]));
  for (const types of days.values()) {
    for (const type of new Set(types)) counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  return [...counts]
    .map(([type, count]) => ({ type, days: count }))
    .sort((a, b) => b.days - a.days || a.type.localeCompare(b.type));
}

/** Dots for the pinned habits among the types of one day. */
export const marksOf = (
  pinned: ReadonlyArray<string>,
  types: ReadonlyArray<string>,
): DayMark[] =>
  pinned
    .filter((type) => types.includes(type))
    .slice(0, MAX_DOTS)
    .map((type) => ({ label: `habit: ${type}`, hue: hueOf(type) }));

/** Adds tags that were found in notes without a section. */
export function withTags(days: DayTypes, tags: DayTypes): DayTypes {
  if (tags.size === 0) return days;
  const all = new Map(days);
  for (const [day, found] of tags) {
    all.set(day, [...new Set([...(days.get(day) ?? []), ...found])]);
  }
  return all;
}
