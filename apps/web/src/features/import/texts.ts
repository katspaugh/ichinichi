import { parseDay } from "@ichinichi/core";
import type { Problem, Report, Unreadable } from "@ichinichi/legacy-import";
import { dayName } from "../../ui/dates";
import { explain } from "../../ui/problems";
import { WITHOUT_ACCOUNT, type Found, type JournalChoice } from "./machine";

const count = (amount: number, one: string, many = `${one}s`) =>
  `${amount} ${amount === 1 ? one : many}`;

const list = new Intl.ListFormat("en");

/** A date of the old app, which may be no day at all. */
export function nameOf(date: string): string {
  const day = parseDay(date);
  if (day) return dayName(day);
  return date === "?" ? "An unknown day" : `"${date}"`;
}

const why: Record<Unreadable, string> = {
  NoKey: "it is encrypted with a key that was not found",
  Damaged: "it is damaged",
  Missing: "it is not stored anywhere that was searched",
  OnlyInCloud: "its text is only in your earlier account",
  Unreachable: "it could not be loaded. Try again later",
};

const from = { device: "on this device", cloud: "in your earlier account" };

const imageName = (name: string) => (name ? `the image "${name}"` : "an image");

/** Whose journal it is, as far as the old app's data tells. */
export function journalName({ id, isSignedIn }: JournalChoice): string {
  if (id === WITHOUT_ACCOUNT) return "Written without an account";
  if (isSignedIn) return "The account you signed in to";
  // An id is all that the old app kept of an account, and sometimes only a number.
  return id.startsWith("account ") ? `Earlier ${id}` : `Earlier account ${id.slice(0, 8)}`;
}

/** What there is to copy. */
export function summary({ days, deleted, images }: Found): string {
  const parts = [
    days > 0 && count(days, "day with notes", "days with notes"),
    images > 0 && count(images, "image"),
    deleted > 0 && count(deleted, "deleted note"),
  ].filter((part) => part !== false);
  return parts.length > 0 ? list.format(parts) : "nothing that can be copied";
}

/** What is there but cannot be copied as things are now. */
export function obstacles({ unread, onlyInCloud, databases }: Found): string[] {
  return [
    unread > 0 && `${count(unread, "note")} cannot be read.`,
    onlyInCloud > 0 &&
      `${count(onlyInCloud, "note is", "notes are")} only in your earlier account, not on this device.`,
    databases > 0 &&
      `${count(databases, "part")} of the earlier storage on this device cannot be opened.`,
  ].filter((line) => line !== false);
}

/** What the import did. */
export function outcome({ imported, alreadyImported, deleted, newImages }: Report): string[] {
  const isNew = imported.length + deleted.length + newImages > 0;
  const here = alreadyImported.length;
  return [
    imported.length + newImages > 0
      ? `${count(imported.length, "day")} and ${count(newImages, "image")} copied and checked.`
      : !isNew && `Nothing${here > 0 ? " new" : ""} was copied.`,
    deleted.length > 0 && `${count(deleted.length, "deleted note")} copied as deleted.`,
    here > 0 && `${count(here, "day was", "days were")} here already.`,
  ].filter((line) => line !== false);
}

/** What the user should know about one thing that did not arrive as it was. */
export function describe(problem: Problem): string {
  switch (problem._tag) {
    case "DatabaseNotRead":
      return `Part of the earlier storage on this device could not be opened (${problem.name}).`;
    case "NoteNotRead":
      return problem.hasOtherCopy
        ? `${nameOf(problem.date)}: brought over, but there is another copy ${from[problem.place]} that cannot be read, because ${why[problem.reason]}.`
        : `${nameOf(problem.date)}: not brought over, because ${why[problem.reason]}.`;
    case "UnusedText":
      return problem.isDeleted
        ? `${dayName(problem.day)}: a deleted note ${from[problem.place]} was left out.`
        : `${dayName(problem.day)}: an older version ${from[problem.place]} was left out.`;
    case "UnusedWeather":
      return `${dayName(problem.day)}: the weather in ${problem.weather.city || "another place"} was left out, because the day has another one.`;
    case "NoteNotSaved":
      return `${dayName(problem.day)}: not saved. ${explain(problem.error)}`;
    case "NoteDiffers":
      return `${dayName(problem.day)}: compare this day with your earlier note. It was not stored exactly as it was.`;
    case "ImageNotRead":
      return problem.hasOtherCopy
        ? `${dayName(problem.day)}: ${imageName(problem.name)} is there, but its copy ${from[problem.place]} cannot be read, because ${why[problem.reason]}.`
        : `${dayName(problem.day)}: ${imageName(problem.name)} is missing, because ${why[problem.reason]}.`;
    case "ImageNotSaved":
      return `${dayName(problem.day)}: ${imageName(problem.name)} was not saved. ${explain(problem.error)}`;
    case "ImageDiffers":
      return `${dayName(problem.day)}: compare ${imageName(problem.name)} with the earlier one. It is not the same.`;
    case "ImageNotUsed":
      return `${nameOf(problem.date)}: ${imageName(problem.name)} was left out, because no note shows it.`;
  }
}

/** The words of text that was left out, so that the user can copy them. */
export function textOf(blocks: ReadonlyArray<string>): string {
  const lines = blocks.map(
    (block) =>
      new DOMParser().parseFromString(block.replace(/<br\b[^>]*>/gi, "\n"), "text/html").body
        .textContent,
  );
  return lines.join("\n").trim();
}
