import { Effect, Layer, Schema } from "effect";
import { BlobId, BlobStore, Envelope } from "@ichinichi/contracts";
import { answer, Database, decoder, type Write } from "./database";

const decodeBlob = decoder(Envelope);
const decodeIds = decoder(Schema.Array(BlobId));

const forget =
  (blobId: BlobId): Write =>
  (transaction) =>
    transaction.objectStore("blobsToUpload").delete(blobId);

export const layer = Layer.effect(
  BlobStore,
  Effect.map(Database, (database) =>
    BlobStore.of({
      put: (blobId, envelope, uploaded) =>
        database.change(["blobs", "blobsToUpload"], async (transaction) => {
          const key = await answer(transaction.objectStore("blobs").getKey(blobId));
          const isNew = key === undefined;
          const writes: Write[] = [];
          if (isNew) writes.push((tx) => tx.objectStore("blobs").put(envelope, blobId));
          if (uploaded) writes.push(forget(blobId));
          else if (isNew) writes.push((tx) => tx.objectStore("blobsToUpload").put(true, blobId));
          return { result: undefined, writes };
        }),
      get: (blobId) =>
        database.read(["blobs"], async (transaction) =>
          decodeBlob(blobId, await answer(transaction.objectStore("blobs").get(blobId))),
        ),
      listPending: database.read(["blobsToUpload"], async (transaction) => {
        const ids = await answer(transaction.objectStore("blobsToUpload").getAllKeys());
        return decodeIds("blobsToUpload", ids) ?? [];
      }),
      markUploaded: (blobId) =>
        database.change(["blobsToUpload"], async () => ({
          result: undefined,
          writes: [forget(blobId)],
        })),
    }),
  ),
);
