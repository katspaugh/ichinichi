import { Context, Schema, type Effect, type Stream } from "effect";
import type { OpenError, StoreError } from "@ichinichi/contracts";
import type { Day, MalformedNote, NewerFormat, Note, Weather } from "@ichinichi/core";

/** The server sent a version this device already has, presented as a newer one. */
export class RolledBack extends Schema.TaggedError<RolledBack>()("RolledBack", {}) {}

/** The record kept changing while it was being saved. */
export class JournalBusy extends Schema.TaggedError<JournalBusy>()("JournalBusy", {}) {}

export type JournalError =
  | StoreError
  | OpenError
  | MalformedNote
  | NewerFormat
  | RolledBack
  | JournalBusy;

/** Fields left out keep their stored value. Blank `blocks` delete the note. */
export interface NoteChange {
  readonly blocks?: ReadonlyArray<string>;
  readonly weather?: Weather | null;
}

export interface DaySummary {
  readonly day: Day;
  readonly sectionTypes: ReadonlyArray<string>;
}

export type JournalEvent =
  | { readonly _tag: "Changed"; readonly day: Day }
  /** Two devices changed the same place. Both versions are in the note. */
  | { readonly _tag: "KeptBoth"; readonly day: Day }
  /** A record could not be read or absorbed. It is kept and retried. */
  | { readonly _tag: "Problem"; readonly error: JournalError };

export class Journal extends Context.Service<
  Journal,
  {
    /** Null when there is no note, or it was deleted. */
    read(day: Day): Effect.Effect<Note | null, JournalError>;
    /**
     * Save an edit. `basedOn` is the note the editor started from; anything stored
     * since then is merged in, never overwritten. Returns what is stored now.
     */
    write(day: Day, change: NoteChange, basedOn: Note | null): Effect.Effect<Note, JournalError>;
    /** The text of a deleted note, or null. Restore it with `write`. */
    removed(day: Day): Effect.Effect<ReadonlyArray<string> | null, JournalError>;
    /** Every note, for search and export. Unreadable records are reported as problems. */
    readonly notes: Effect.Effect<ReadonlyArray<Note>, StoreError>;
    /** Days that have a note. Unreadable records are reported as problems. */
    readonly days: Effect.Effect<ReadonlyArray<DaySummary>, StoreError>;
    /**
     * Merge everything received from the server. Later arrivals are merged as they
     * come. Run it once at start-up, after subscribing to `events`, or the user is
     * not told about merges that were left from the last run.
     */
    readonly absorb: Effect.Effect<void, StoreError>;
    /** Events from the moment of subscribing. */
    readonly events: Stream.Stream<JournalEvent>;
  }
>()("@ichinichi/journal/Journal") {}
