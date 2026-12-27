import type { Day } from "@ichinichi/core";

const messages = [
  "Nothing here — it was probably a busy day!",
  "This day slipped by without a note",
  "Some days are best lived, not written about",
  "A quiet day in the journal",
  "This page stayed blank — and that's okay",
  "No words captured, but the day still happened",
  "Sometimes silence is the best entry",
  "An unwritten day, full of its own stories",
  "The pen rested on this one",
  "Not every day needs to be documented",
];

/** What an empty past day says. The same day always says the same. */
export function emptyMessage(day: Day): string {
  const sum = [...day].reduce((hash, char) => (hash * 33 + char.charCodeAt(0)) % 9973, 5381);
  return messages[sum % messages.length];
}
