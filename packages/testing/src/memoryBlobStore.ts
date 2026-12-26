import { Effect, Layer } from "effect";
import { BlobStore, type BlobId, type Envelope } from "@ichinichi/contracts";

export const layer = Layer.sync(BlobStore, () => {
  const blobs = new Map<BlobId, Envelope>();
  const pending = new Set<BlobId>();

  return BlobStore.of({
    put: (blobId, envelope, uploaded) =>
      Effect.sync(() => {
        if (uploaded) pending.delete(blobId);
        if (blobs.has(blobId)) return;
        blobs.set(blobId, envelope);
        if (!uploaded) pending.add(blobId);
      }),
    get: (blobId) => Effect.sync(() => blobs.get(blobId) ?? null),
    listPending: Effect.sync(() => [...pending]),
    markUploaded: (blobId) => Effect.sync(() => void pending.delete(blobId)),
  });
});
