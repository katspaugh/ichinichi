import { Effect, Schema } from "effect";
import { Day } from "./day";
import { Version } from "./version";

export const Weather = Schema.Struct({
  icon: Schema.String,
  temperatureHigh: Schema.Finite,
  temperatureLow: Schema.Finite,
  unit: Schema.Literals(["C", "F"]),
  city: Schema.String,
});
export type Weather = typeof Weather.Type;

export const Note = Schema.Struct({
  day: Day,
  version: Version,
  /** Top-level HTML nodes in order. An empty list is a deleted note. */
  blocks: Schema.Array(Schema.String),
  /** The text a deleted note had, so that it can be restored. */
  removed: Schema.optionalKey(Schema.Array(Schema.String)),
  weather: Schema.NullOr(Weather),
  /** ISO time of the last write, for display only. Never decides a conflict. */
  updatedAt: Schema.String,
});
export type Note = typeof Note.Type;

/** Not a note, or damaged. */
export class MalformedNote extends Schema.TaggedError<MalformedNote>()("MalformedNote", {}) {}

/** Written by a newer version of the app. */
export class NewerFormat extends Schema.TaggedError<NewerFormat>()("NewerFormat", {}) {}

const FORMAT = 1;
const Stored = Schema.fromJsonString(
  Schema.Struct({ v: Schema.Literal(FORMAT), note: Note }),
);
const AnyFormat = Schema.fromJsonString(Schema.Struct({ v: Schema.Int }));

export const encodeNote = (note: Note): string =>
  Schema.encodeSync(Stored)({ v: FORMAT, note });

export const decodeNote = Effect.fnUntraced(function* (
  text: string,
): Effect.fn.Return<Note, MalformedNote | NewerFormat> {
  const { v } = yield* Schema.decodeUnknownEffect(AnyFormat)(text).pipe(
    Effect.mapError(() => new MalformedNote()),
  );
  if (v > FORMAT) return yield* new NewerFormat();
  const { note } = yield* Schema.decodeUnknownEffect(Stored)(text).pipe(
    Effect.mapError(() => new MalformedNote()),
  );
  return note;
});

/** What a reader sees: the text without its markup, and one character for each image. */
const shownText = (blocks: readonly string[]) =>
  blocks
    .join("")
    .replace(/<img\b[^>]*>/gi, "\uFFFC")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;|&#160;|&#xa0;|\u00A0/gi, " ");

/** True when the note has neither text nor an image. */
export const isBlank = (blocks: readonly string[]): boolean => shownText(blocks).trim() === "";

/** How much there is to read. An image counts as one character. */
export const lengthOf = (blocks: readonly string[]): number => shownText(blocks).trim().length;

/** True if `after` is `before` with nothing added, so all it has was there in this order. */
export function onlyRemoves(before: readonly string[], after: readonly string[]): boolean {
  const left = shownText(after);
  let found = 0;
  for (const character of shownText(before).split("")) {
    if (character === left[found]) found++;
  }
  return found === left.length;
}

/** Section types (`+run`) present in the note, in order of first use. */
export function sectionTypes(blocks: readonly string[]): string[] {
  const found = blocks.flatMap((block) =>
    [...block.matchAll(/data-section-type="([a-z][a-z-]*)"/g)].map((match) => match[1]),
  );
  return [...new Set(found)];
}
