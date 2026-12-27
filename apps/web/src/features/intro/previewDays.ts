import { compareDays, dayFromParts, dayParts, daysInMonth, type Day } from "@ichinichi/core";

export interface PreviewDay {
  readonly day: Day;
  readonly hasNote: boolean;
}

/** Looks random, but is the same each time: about six days in ten. */
function isWritten(seed: number, day: number): boolean {
  const x = Math.sin(seed * 9999 + day * 7) * 10000;
  return x - Math.floor(x) < 0.6;
}

/** This month with invented notes. `blanks` is the space before its first day, from Monday. */
export function previewDays(today: Day): {
  readonly blanks: number;
  readonly days: ReadonlyArray<PreviewDay>;
} {
  const { year, month } = dayParts(today);
  const days = Array.from({ length: daysInMonth(year, month) }, (_, index) =>
    dayFromParts({ year, month, day: index + 1 }),
  ).flatMap((day, index) =>
    day === null
      ? []
      : [
          {
            day,
            hasNote: compareDays(day, today) < 0 && isWritten(year * 12 + month - 1, index + 1),
          },
        ],
  );
  return { blanks: (new Date(year, month - 1, 1).getDay() + 6) % 7, days };
}
