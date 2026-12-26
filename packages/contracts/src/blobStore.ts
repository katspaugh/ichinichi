import { Context, type Effect } from "effect";
import type { Envelope } from "./envelope";
import type { BlobId } from "./ids";
import type { StoreError } from "./recordStore";

/** Sealed images on this device. A blob never changes once stored. */
export class BlobStore extends Context.Service<
  BlobStore,
  {
    /** Stores a blob. `uploaded` is true when it came from the server. */
    put(blobId: BlobId, envelope: Envelope, uploaded: boolean): Effect.Effect<void, StoreError>;
    get(blobId: BlobId): Effect.Effect<Envelope | null, StoreError>;
    readonly listPending: Effect.Effect<ReadonlyArray<BlobId>, StoreError>;
    markUploaded(blobId: BlobId): Effect.Effect<void, StoreError>;
  }
>()("@ichinichi/contracts/BlobStore") {}
