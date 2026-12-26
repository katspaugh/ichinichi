import { Context, Schema, type Effect, type Stream } from "effect";
import type { Envelope, ServerRecord } from "./envelope";
import type { BlobId, JournalId, RecordId } from "./ids";

/** No network, or the server failed. Retry with backoff. */
export class Offline extends Schema.TaggedError<Offline>()("Offline", {}) {}

/** The session ended. Stop until the user signs in. */
export class Unauthorized extends Schema.TaggedError<Unauthorized>()("Unauthorized", {}) {}

/** The server refused or answered nonsense. Report; do not retry in a loop. */
export class Rejected extends Schema.TaggedError<Rejected>()("Rejected", {
  message: Schema.String,
}) {}

export type RemoteError = Offline | Unauthorized | Rejected;

export interface PullPage {
  /** Oldest change first. One record appears at most once per page. */
  readonly records: ReadonlyArray<ServerRecord>;
  readonly cursor: string;
  readonly hasMore: boolean;
}

export type PushOutcome =
  | { readonly _tag: "Accepted"; readonly record: ServerRecord }
  /** The server holds a different version. Null means it has none. */
  | { readonly _tag: "Conflict"; readonly current: ServerRecord | null };

export class RemoteJournal extends Context.Service<
  RemoteJournal,
  {
    pull(
      journalId: JournalId,
      after: string | null,
      limit: number,
    ): Effect.Effect<PullPage, RemoteError>;
    /** Stored as `baseSeq + 1`, only while the server is still at `baseSeq` (0: no record). */
    push(
      journalId: JournalId,
      recordId: RecordId,
      baseSeq: number,
      envelope: Envelope,
    ): Effect.Effect<PushOutcome, RemoteError>;
    /** Repeating an upload is harmless. */
    putBlob(
      journalId: JournalId,
      blobId: BlobId,
      envelope: Envelope,
    ): Effect.Effect<void, RemoteError>;
    getBlob(journalId: JournalId, blobId: BlobId): Effect.Effect<Envelope | null, RemoteError>;
    /** A hint that something changed. It may be missed or repeated; pull is the truth. */
    changes(journalId: JournalId): Stream.Stream<void, RemoteError>;
  }
>()("@ichinichi/contracts/RemoteJournal") {}
