import { dayParts, type Day } from "@ichinichi/core";

/** The user's language. Some systems report one that no browser function accepts. */
export function userLocale(): string {
  try {
    return Intl.getCanonicalLocales(navigator.language)[0] ?? "en-US";
  } catch {
    return "en-US";
  }
}

export const dateOf = (day: Day): Date => {
  const { year, month, day: date } = dayParts(day);
  return new Date(year, month - 1, date);
};

const long = new Intl.DateTimeFormat("en-US", {
  weekday: "long",
  year: "numeric",
  month: "long",
  day: "numeric",
});

/** "Saturday, December 26, 2026" */
export const dayName = (day: Day): string => long.format(dateOf(day));

const monthNames = Array.from({ length: 12 }, (_, month) =>
  new Date(2000, month, 1).toLocaleDateString("en-US", { month: "long" }),
);

/** `month` is 1 to 12. */
export const monthName = (month: number): string => monthNames[month - 1];
