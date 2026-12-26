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

/** Random id of one sealed blob. */
export const BlobId = Schema.NonEmptyString.pipe(Schema.brand("BlobId"));
export type BlobId = typeof BlobId.Type;
