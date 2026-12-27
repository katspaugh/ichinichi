import { Schema } from "effect";

/** Random id of one journal. Not derived from the account. */
export const JournalId = Schema.NonEmptyString.pipe(Schema.brand("JournalId"));
export type JournalId = typeof JournalId.Type;

/** Keyed hash of a record's name. Reveals neither the day nor the kind. */
export const RecordId = Schema.NonEmptyString.pipe(Schema.brand("RecordId"));
export type RecordId = typeof RecordId.Type;

/** Which journal key sealed an envelope. */
export const KeyId = Schema.NonEmptyString.pipe(Schema.brand("KeyId"));
export type KeyId = typeof KeyId.Type;

/**
 * Id of one sealed blob: random, or a keyed hash for an image of the old app. It is
 * part of a path on the server, so it has no character with a meaning there.
 */
export const BlobId = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,200}$/)).pipe(
  Schema.brand("BlobId"),
);
export type BlobId = typeof BlobId.Type;

/** For ids that come from the text of a note, which may contain anything. */
export const isBlobId = Schema.is(BlobId);
