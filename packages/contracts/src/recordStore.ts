import { Context, Schema, type Effect, type Stream } from "effect";
import type { Envelope, ServerRecord } from "./envelope";
import type { RecordId } from "./ids";

export interface LocalRecord {
  readonly recordId: RecordId;
  /** Rises on every change to this record on this device. Guards writes across tabs. */
  readonly revision: number;
  /** What the user sees. Null until the first server version is absorbed. */
  readonly local: Envelope | null;
  /** The last server version `local` was built on. */
  readonly base: ServerRecord | null;
  /** A newer server version that has not been merged into `local` yet. */
  readonly incoming: ServerRecord | null;
  /** Sent to the server, outcome unknown. Resent unchanged until it is known. */
  readonly inFlight: Envelope | null;
}

export interface PushJob {
  readonly recordId: RecordId;
  readonly baseSeq: number;
  readonly envelope: Envelope;
}

/** Storage cannot be used at all, for example in some private windows. */
export class StoreUnavailable extends Schema.TaggedError<StoreUnavailable>()("StoreUnavailable", {
  cause: Schema.Defect(),
}) {}

export class StoreFull extends Schema.TaggedError<StoreFull>()("StoreFull", {}) {}

/** The record changed since it was read. Read it again, merge, and retry. */
export class StaleRecord extends Schema.TaggedError<StaleRecord>()("StaleRecord", {}) {}

/** A newer app version has changed the storage. This tab must be reloaded. */
export class StoreOutdated extends Schema.TaggedError<StoreOutdated>()("StoreOutdated", {}) {}

/** Another tab still runs an older app version. The user must close it first. */
export class StoreBlocked extends Schema.TaggedError<StoreBlocked>()("StoreBlocked", {}) {}

/** Something stored cannot be understood. It is kept, never written over. */
export class StoreDamaged extends Schema.TaggedError<StoreDamaged>()("StoreDamaged", {
  /** The record, blob or value concerned. */
  id: Schema.String,
}) {}

export type StoreError =
  | StoreUnavailable
  | StoreFull
  | StoreOutdated
  | StoreBlocked
  | StoreDamaged;

/**
 * Sealed records on this device. Each method is one atomic step, durable once it
 * succeeds, and safe to call from several tabs.
 */
export class RecordStore extends Context.Service<
  RecordStore,
  {
    get(recordId: RecordId): Effect.Effect<LocalRecord | null, StoreError>;
    /** Every readable record. One damaged record must not hide the others. */
    readonly list: Effect.Effect<ReadonlyArray<LocalRecord>, StoreError>;
    /** Ids of the records `list` had to leave out. The user must be told about them. */
    readonly damaged: Effect.Effect<ReadonlyArray<string>, StoreError>;
    /**
     * Records to push: `local` differs from `base` and nothing is `incoming`. Leaves
     * damaged ones out.
     */
    readonly listPending: Effect.Effect<ReadonlyArray<RecordId>, StoreError>;

    /** User edit. `expectedRevision` is 0 for a record that does not exist yet. */
    writeLocal(
      recordId: RecordId,
      local: Envelope,
      expectedRevision: number,
    ): Effect.Effect<LocalRecord, StoreError | StaleRecord>;

    /** Accept `incoming` as the new base and `local` as the merge of both. */
    absorbIncoming(
      recordId: RecordId,
      local: Envelope,
      expectedRevision: number,
    ): Effect.Effect<LocalRecord, StoreError | StaleRecord>;

    /**
     * Record server versions as `incoming` and, in the same step, move the cursor.
     * Never touches `local`. Versions no newer than `base` or `incoming` are ignored.
     * A version identical to `inFlight` or `local` is our own write coming back: it
     * becomes `base` directly. Any other version clears `inFlight`. A damaged record
     * is set aside, not deleted, and starts over from the server's version.
     */
    receive(records: ReadonlyArray<ServerRecord>, cursor?: string): Effect.Effect<void, StoreError>;

    /**
     * What to send now, or null if the record is not pending. Marks it `inFlight`.
     * While an earlier send is unresolved, returns that same envelope again, so a
     * lost reply can be recognised instead of being merged with its own successor.
     */
    startPush(recordId: RecordId): Effect.Effect<PushJob | null, StoreError>;

    /**
     * The server refused `envelope`, so the next push sends what is `local` by then.
     * Does nothing if another version is `inFlight`, and is not announced in `changes`.
     * Not for a missing answer: that version may have arrived.
     */
    abandonPush(recordId: RecordId, envelope: Envelope): Effect.Effect<void, StoreError>;

    /**
     * The server accepted `pushed`. It becomes `base` and clears `inFlight`; `local`
     * stays as it is, so an edit made during the push remains pending. Drops an
     * `incoming` that is not newer.
     */
    settlePush(pushed: ServerRecord): Effect.Effect<void, StoreError>;

    readonly cursor: Effect.Effect<string | null, StoreError>;
    /**
     * Ids changed after subscribing, including changes made by other tabs. A hint to
     * read again: rarely, the change it announces then failed and was not stored.
     */
    readonly changes: Stream.Stream<RecordId>;
  }
>()("@ichinichi/contracts/RecordStore") {}
