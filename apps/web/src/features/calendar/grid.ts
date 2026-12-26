import { dayFromParts, daysInMonth, type Day } from "@ichinichi/core";
import { dayName } from "../../ui/dates";

/** Weeks of a month, with null before the first and after the last day. */
export function weeksOf(year: number, month: number, weekStart: number): (Day | null)[][] {
  const lead = (new Date(year, month - 1, 1).getDay() - weekStart + 7) % 7;
  const cells = Array.from({ length: Math.ceil((lead + daysInMonth(year, month)) / 7) * 7 }, (_, i) =>
    dayFromParts({ year, month, day: i - lead + 1 }),
  );
  return Array.from({ length: cells.length / 7 }, (_, week) => cells.slice(week * 7, week * 7 + 7));
}

export function weekdays(
  locale: string,
  weekStart: number,
): { readonly index: number; readonly label: string }[] {
  const name = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" });
  return Array.from({ length: 7 }, (_, i) => {
    const index = (weekStart + i) % 7;
    // 4 January 1970 was a Sunday.
    return { index, label: name.format(new Date(Date.UTC(1970, 0, 4 + index))) };
  });
}

export function cellLabel(day: Day, hasNote: boolean, habits: ReadonlyArray<string>): string {
  return [
    dayName(day),
    ...(hasNote ? ["has note"] : []),
    ...(habits.length ? [`habits: ${habits.join(", ")}`] : []),
  ].join(", ");
}
