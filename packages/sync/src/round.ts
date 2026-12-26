import { Effect } from "effect";
import {
  BlobStore,
  Offline,
  RecordStore,
  Rejected,
  RemoteJournal,
  type BlobId,
  type JournalId,
  type RecordId,
  type RemoteError,
  type StoreError,
} from "@ichinichi/contracts";
import type { RoundOutcome, SyncProblem } from "./syncMachine";

const PAGE_SIZE = 100;
/** After this many failed rounds an item no longer holds up the ones after it. */
const PATIENCE = 3;

/** A request that never answers counts as no connection. */
const within = (duration: "1 minute" | "5 minutes") =>
  Effect.timeoutOrElse({ duration, orElse: () => Effect.fail(new Offline()) });

/**
 * One exchange with the server: pull everything, then send everything. It may be
 * interrupted between any two steps; the next round picks up where it stopped.
 */
export const makeRound = Effect.fnUntraced(function* (journalId: JournalId) {
  const records = yield* RecordStore;
  const blobs = yield* BlobStore;
  const remote = yield* RemoteJournal;
  /** Failed rounds in a row for each item, while the server could be reached. */
  const failures = new Map<RecordId | BlobId, number>();

  const pull = Effect.gen(function* () {
    let after = yield* records.cursor;
    for (;;) {
      const page = yield* remote.pull(journalId, after, PAGE_SIZE).pipe(within("1 minute"));
      yield* records.receive(page.records, page.cursor);
      if (!page.hasMore) return;
      if (page.cursor === after) {
        return yield* new Rejected({ message: "The server keeps sending the same page" });
      }
      after = page.cursor;
    }
  });

  const uploadBlob = Effect.fnUntraced(function* (blobId: BlobId) {
    const envelope = yield* blobs.get(blobId);
    if (!envelope) return;
    yield* remote.putBlob(journalId, blobId, envelope).pipe(within("5 minutes"));
    yield* blobs.markUploaded(blobId);
  });

  return Effect.gen(function* () {
    const problems: SyncProblem[] = [];
    const triedBlobs = new Set<BlobId>();

    /** Keeps the trouble of one item away from the others. */
    const attempt = (
      item: RecordId | BlobId,
      work: Effect.Effect<void, RemoteError | StoreError>,
    ) =>
      work.pipe(
        Effect.tap(() => Effect.sync(() => failures.delete(item))),
        Effect.catchTags({
          Rejected: ({ message }) =>
            Effect.sync(() => void problems.push({ _tag: "Refused", item, message })),
          Offline: (error) => {
            const count = (failures.get(item) ?? 0) + 1;
            failures.set(item, count);
            if (count < PATIENCE) return Effect.fail(error);
            return Effect.sync(() => void problems.push({ _tag: "KeepsFailing", item }));
          },
        }),
      );

    const uploadBlobs = Effect.gen(function* () {
      for (const blobId of yield* blobs.listPending) {
        if (triedBlobs.has(blobId)) continue;
        triedBlobs.add(blobId);
        yield* attempt(blobId, uploadBlob(blobId));
      }
    });

    const push = Effect.fnUntraced(function* (recordId: RecordId) {
      // From here on the envelope is fixed. Any image in it was stored earlier, so
      // uploading what is pending now puts every image on the server before its note.
      const job = yield* records.startPush(recordId);
      if (!job) return;
      yield* uploadBlobs;
      const reply = yield* remote
        .push(journalId, recordId, job.baseSeq, job.envelope)
        .pipe(within("1 minute"));
      if (reply._tag === "Accepted") return yield* records.settlePush(reply.record);
      if (!reply.current || reply.current.seq <= job.baseSeq) {
        return void problems.push({ _tag: "LostByServer", item: recordId });
      }
      yield* records.receive([reply.current]);
    });

    return yield* Effect.gen(function* () {
      yield* pull.pipe(
        Effect.catchTag("Rejected", ({ message }) =>
          Effect.sync(() => void problems.push({ _tag: "Refused", item: null, message })),
        ),
      );
      yield* uploadBlobs;
      for (const recordId of yield* records.listPending) {
        yield* attempt(recordId, push(recordId));
      }
      return { _tag: "Done", problems } satisfies RoundOutcome;
    }).pipe(
      Effect.catchTags({
        Offline: () => Effect.succeed<RoundOutcome>({ _tag: "Offline" }),
        Unauthorized: () => Effect.succeed<RoundOutcome>({ _tag: "Unauthorized" }),
      }),
      Effect.catch((error) =>
        Effect.succeed<RoundOutcome>({
          _tag: "Done",
          problems: [...problems, { _tag: "StoreFailed", error }],
        }),
      ),
    );
  });
});
