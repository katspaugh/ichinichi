import { Option, Schema } from "effect";

const DayText = /^(\d{2})-(\d{2})-(\d{4})$/;

/** A calendar day as `DD-MM-YYYY`, the form used in URLs and existing journals. */
export const Day = Schema.String.check(
  Schema.makeFilter((text) => isRealDay(text) || "Expected a real day as DD-MM-YYYY"),
).pipe(Schema.brand("Day"));
export type Day = typeof Day.Type;

export interface DayParts {
  year: number;
  /** 1 to 12 */
  month: number;
  day: number;
}

const pad = (value: number, width: number) => String(value).padStart(width, "0");

export function daysInMonth(year: number, month: number): number {
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
}

function isRealDay(text: string): boolean {
  const match = DayText.exec(text);
  if (!match) return false;
  const [day, month, year] = [Number(match[1]), Number(match[2]), Number(match[3])];
  return year >= 1 && day >= 1 && day <= daysInMonth(year, month);
}

const decodeDay = Schema.decodeUnknownOption(Day);

export const parseDay = (text: string): Day | null => Option.getOrNull(decodeDay(text));

export const dayFromParts = ({ year, month, day }: DayParts): Day | null =>
  parseDay(`${pad(day, 2)}-${pad(month, 2)}-${pad(year, 4)}`);

export function dayParts(day: Day): DayParts {
  return {
    day: Number(day.slice(0, 2)),
    month: Number(day.slice(3, 5)),
    year: Number(day.slice(6)),
  };
}

/** The day on the device's own clock. */
export function dayFromDate(date: Date): Day {
  return dayFromParts({
    year: date.getFullYear(),
    month: date.getMonth() + 1,
    day: date.getDate(),
  }) as Day;
}

/** Negative when `a` is earlier than `b`. */
export function compareDays(a: Day, b: Day): number {
  const [x, y] = [dayParts(a), dayParts(b)];
  return x.year - y.year || x.month - y.month || x.day - y.day;
}

export function previousDay(day: Day): Day | null {
  const { year, month, day: date } = dayParts(day);
  if (date > 1) return dayFromParts({ year, month, day: date - 1 });
  if (month > 1) {
    return dayFromParts({ year, month: month - 1, day: daysInMonth(year, month - 1) });
  }
  return dayFromParts({ year: year - 1, month: 12, day: 31 });
}

/** Same date a month earlier, or that month's last day if it is shorter. */
export function monthBefore(day: Day): Day | null {
  const parts = dayParts(day);
  const month = parts.month === 1 ? 12 : parts.month - 1;
  const year = parts.month === 1 ? parts.year - 1 : parts.year;
  return dayFromParts({ year, month, day: Math.min(parts.day, daysInMonth(year, month)) });
}
