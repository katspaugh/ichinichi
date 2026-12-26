import type { JournalError } from "@ichinichi/journal";
import type { StoreError } from "@ichinichi/contracts";
import { parseDay, Weather, type Day } from "@ichinichi/core";
import { Effect, Option, Schema } from "effect";
import { toBlocks } from "./html";

/** Where an old note or image was found. */
export type Place = "device" | "cloud";

const Unreadable = Schema.Literals([
  /** Sealed with a key that is neither on this device nor in the account. */
  "NoKey",
  /** Not what the old app writes, or altered. */
  "Damaged",
  /** Mentioned, but not stored in any place that was read. */
  "Missing",
  /** This device only knows that the note exists in the account. */
  "OnlyInCloud",
  /** The server did not answer. Try again. */
  "Unreachable",
]);
export type Unreadable = typeof Unreadable.Type;

export class CannotRead extends Schema.TaggedError<CannotRead>()("CannotRead", {
  reason: Unreadable,
}) {}

export interface OldNote {
  readonly day: Day;
  /** Top-level HTML nodes, with the image ids of the old app. */
  readonly blocks: ReadonlyArray<string>;
  readonly weather: Weather | null;
  /** Milliseconds. 0 if the old app did not store a valid time. */
  readonly updatedAt: number;
  /** Deleted in the old app, which could still restore this text. */
  readonly isDeleted: boolean;
  readonly place: Place;
}

export interface OldImage {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly width: number;
  readonly height: number;
  /** The day it was added to, as stored. */
  readonly date: string;
  readonly isDeleted: boolean;
  readonly place: Place;
  /** Read only when needed, because all images together may not fit in memory. */
  readonly bytes: Effect.Effect<Uint8Array, CannotRead>;
}

/** A row of the old app that cannot be turned into a note. */
export interface UnreadNote {
  /** As stored, so it may not be a day at all. */
  readonly date: string;
  readonly reason: Unreadable;
  readonly place: Place;
}

/** What one place holds of one journal. */
export interface OldJournal {
  /** The old account's id, or "local" for a journal without an account. */
  readonly id: string;
  readonly notes: ReadonlyArray<OldNote>;
  readonly images: ReadonlyArray<OldImage>;
  readonly unreadNotes: ReadonlyArray<UnreadNote>;
  /** Databases of this journal of which nothing could be read. */
  readonly unreadDatabases: ReadonlyArray<string>;
}

/** Something that is in the old journal but did not reach the new one as it was. */
export type Problem =
  | { readonly _tag: "DatabaseNotRead"; readonly name: string }
  | {
      readonly _tag: "NoteNotRead";
      readonly date: string;
      readonly reason: Unreadable;
      readonly place: Place;
      /** Another copy of this day was read. This one may have had other text. */
      readonly hasOtherCopy: boolean;
    }
  /**
   * Text that was not brought over: of an outdated or deleted copy, or of a deleted
   * note on a day that has another text in the new journal.
   */
  | {
      readonly _tag: "UnusedText";
      readonly day: Day;
      readonly place: Place;
      readonly isDeleted: boolean;
      readonly blocks: ReadonlyArray<string>;
    }
  /** A day has only one weather, and another copy or the new journal had one already. */
  | {
      readonly _tag: "UnusedWeather";
      readonly day: Day;
      readonly place: Place;
      readonly weather: Weather;
    }
  | { readonly _tag: "NoteNotSaved"; readonly day: Day; readonly error: JournalError }
  /** Reading the note, or a deleted note's text, back gave something else than what was in the old app. */
  | { readonly _tag: "NoteDiffers"; readonly day: Day }
  | {
      readonly _tag: "ImageNotRead";
      readonly day: Day;
      readonly id: string;
      readonly name: string;
      readonly reason: Unreadable;
      readonly place: Place;
      /** Another copy of this image was imported. */
      readonly hasOtherCopy: boolean;
    }
  | {
      readonly _tag: "ImageNotSaved";
      readonly day: Day;
      readonly id: string;
      readonly name: string;
      readonly error: StoreError;
    }
  | {
      readonly _tag: "ImageDiffers";
      readonly day: Day;
      readonly id: string;
      readonly name: string;
    }
  /** Not deleted, but no imported note shows it, so there is no place for it. */
  | {
      readonly _tag: "ImageNotUsed";
      readonly date: string;
      readonly id: string;
      readonly name: string;
    };

const decodeWeather = Schema.decodeUnknownOption(Weather);

/** Null for a date that is not a day. The old app never checked. */
export function makeNote(
  place: Place,
  stored: {
    readonly date: string;
    readonly content: string;
    readonly weather?: unknown;
    readonly updatedAt: number;
    readonly isDeleted: boolean;
  },
): OldNote | null {
  const day = parseDay(stored.date);
  return (
    day && {
      day,
      blocks: toBlocks(stored.content),
      weather: Option.getOrNull(decodeWeather(stored.weather)),
      updatedAt: stored.updatedAt,
      isDeleted: stored.isDeleted,
      place,
    }
  );
}

export const toTime = (text: unknown): number =>
  typeof text === "string" ? Date.parse(text) || 0 : 0;

const decodeId = Schema.decodeUnknownOption(Schema.Struct({ id: Schema.String }));

/** Stands for a row that does not describe an image, so that the image is not forgotten. */
export const damagedImage = (place: Place, row: unknown): OldImage => ({
  id: Option.match(decodeId(row), { onNone: () => "?", onSome: ({ id }) => id }),
  name: "",
  type: "",
  width: 0,
  height: 0,
  date: "?",
  isDeleted: false,
  place,
  bytes: Effect.fail(new CannotRead({ reason: "Damaged" })),
});

const decodeDate = Schema.decodeUnknownOption(Schema.Struct({ date: Schema.String }));

export const unreadNote = (place: Place, row: unknown, reason: Unreadable): UnreadNote => ({
  date: Option.match(decodeDate(row), { onNone: () => "?", onSome: ({ date }) => date }),
  reason,
  place,
});
