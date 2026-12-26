import { Context, Schema, type Effect } from "effect";
import type { Envelope } from "./envelope";
import { KeyId, type BlobId, type RecordId } from "./ids";

/** Sealed by a journal key this device does not hold. Retry once it does. */
export class UnknownKey extends Schema.TaggedError<UnknownKey>()("UnknownKey", { keyId: KeyId }) {}

/** Altered, or sealed for another journal, record or key. */
export class Tampered extends Schema.TaggedError<Tampered>()("Tampered", {}) {}

/** Sealed by a newer version of the app. Readable after an update. */
export class NewerEnvelope extends Schema.TaggedError<NewerEnvelope>()("NewerEnvelope", {
  version: Schema.Int,
}) {}

export type OpenError = UnknownKey | Tampered | NewerEnvelope;

/** Seals and opens content for one unlocked journal. */
export class JournalCrypto extends Context.Service<
  JournalCrypto,
  {
    /** Same name, same journal: same id on every device. */
    recordIdFor(name: string): Effect.Effect<RecordId>;
    /** Binds the envelope to this journal, record and key, and pads the text. */
    seal(recordId: RecordId, text: string): Effect.Effect<Envelope>;
    open(recordId: RecordId, envelope: Envelope): Effect.Effect<string, OpenError>;
    sealBlob(blobId: BlobId, bytes: Uint8Array): Effect.Effect<Envelope>;
    openBlob(blobId: BlobId, envelope: Envelope): Effect.Effect<Uint8Array, OpenError>;
    /** An unguessable id that will never be produced again. */
    readonly randomId: Effect.Effect<string>;
  }
>()("@ichinichi/contracts/JournalCrypto") {}
