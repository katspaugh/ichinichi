import { Context, Effect, Layer, type Scope } from "effect";
import {
  BlobStore,
  JournalId,
  RecordStore,
  RemoteJournal,
  type BlobId,
  type Envelope,
  type SyncPermit,
} from "@ichinichi/contracts";
import { runTest } from "@ichinichi/testing";
import { TestClock } from "effect/testing";
import { layer, SyncEngine, SyncLock, unsharedLock } from "../src/index";

export const journalId = JournalId.make("journal");
/** Only crypto may create a permit. This pretends the recovery key was confirmed. */
export const permit = { journalId } as SyncPermit;

/** Runs a test effect on a clock that moves only when told to. */
export const runOnTestClock = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
  runTest(Effect.provide(effect, TestClock.layer()));

/** Lets a few seconds pass, enough for a chain of steps that each wait for the last. */
export const settle = TestClock.adjust("1 second").pipe(Effect.repeat({ times: 5 }));

export const makeBlobStore = Effect.sync(() => {
  const blobs = new Map<BlobId, { envelope: Envelope; uploaded: boolean }>();
  return BlobStore.of({
    put: (blobId, envelope, uploaded) =>
      Effect.sync(() => {
        const known = blobs.get(blobId);
        blobs.set(blobId, {
          envelope: known?.envelope ?? envelope,
          uploaded: uploaded || known?.uploaded === true,
        });
      }),
    get: (blobId) => Effect.sync(() => blobs.get(blobId)?.envelope ?? null),
    listPending: Effect.sync(() =>
      [...blobs].filter(([, blob]) => !blob.uploaded).map(([blobId]) => blobId),
    ),
    markUploaded: (blobId) =>
      Effect.sync(() => {
        const blob = blobs.get(blobId);
        if (blob) blobs.set(blobId, { ...blob, uploaded: true });
      }),
  });
});

export interface Services {
  readonly records: RecordStore["Service"];
  readonly blobs: BlobStore["Service"];
  readonly remote: RemoteJournal["Service"];
  readonly lock?: Layer.Layer<SyncLock>;
}

/** A running engine, until the scope closes. */
export const startEngine = ({ records, blobs, remote, lock = unsharedLock }: Services) =>
  Layer.build(
    layer(permit).pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.succeed(RecordStore, records),
          Layer.succeed(BlobStore, blobs),
          Layer.succeed(RemoteJournal, remote),
          lock,
        ),
      ),
    ),
  ).pipe(Effect.map((services) => Context.get(services, SyncEngine)));
