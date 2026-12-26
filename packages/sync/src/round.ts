import { Duration, Effect } from "effect";
import {
  BlobStore,
  Offline,
  RecordStore,
  Rejected,
  RemoteJournal,
  sameEnvelope,
  StoreDamaged,
  type BlobId,
  type JournalId,
  type RecordId,
  type RemoteError,
  type ServerRecord,
  type StoreError,
} from "@ichinichi/contracts";
import type { RoundOutcome, StoreClosed, SyncProblem } from "./syncMachine";

const PAGE_SIZE = 100;
/** After this many failed rounds an item no longer holds up the ones after it. */
const PATIENCE = 3;

/** A request that never answers counts as no connection. */
const within = (duration: "1 minute" | "5 minutes") =>
  Effect.timeoutOrElse({ duration, orElse: () => Effect.fail(new Offline()) });

/**
 * The journal gets this long without any progress before its merges count as stuck.
 * Nothing in the store tells "not yet" from "never", so this can only be a guess.
 */
const MERGE_PATIENCE = Duration.seconds(10);
const MERGE_CHECK = Duration.millis(100);

const isStoreClosed = (error: StoreError): error is StoreClosed =>
  error._tag === "StoreOutdated" || error._tag === "StoreBlocked";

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
  /** Records that may hold a version the journal has yet to merge. Null: unknown. */
  let received: Set<RecordId> | null = null;
  /** Versions the journal had its chance to merge and did not, by `seq`. */
  const unmerged = new Map<RecordId, number>();

  const receive = Effect.fnUntraced(function* (
    versions: ReadonlyArray<ServerRecord>,
    cursor?: string,
  ) {
    yield* records.receive(versions, cursor);
    for (const { recordId } of versions) received?.add(recordId);
  });

  const pull = Effect.gen(function* () {
    let after = yield* records.cursor;
    for (;;) {
      const page = yield* remote.pull(journalId, after, PAGE_SIZE).pipe(within("1 minute"));
      yield* receive(page.records, page.cursor);
      if (!page.hasMore) return;
      if (page.cursor === after) {
        return yield* new Rejected({ message: "The server keeps sending the same page" });
      }
      after = page.cursor;
    }
  });

  const uploadBlob = Effect.fnUntraced(function* (blobId: BlobId) {
    const envelope = yield* blobs.get(blobId);
    if (!envelope) return yield* new StoreDamaged({ id: blobId });
    yield* remote.putBlob(journalId, blobId, envelope).pipe(within("5 minutes"));
    yield* blobs.markUploaded(blobId);
  });

  const incomingSeq = (recordId: RecordId) =>
    records.get(recordId).pipe(
      Effect.map((record) => record?.incoming?.seq ?? null),
      // Counted with the damaged ones instead.
      Effect.catchTag("StoreDamaged", () => Effect.succeed(null)),
    );

  /**
   * Lets the journal merge what arrived. The engine cannot open a version, so one
   * that stays unmerged while nothing else moves either is taken for unreadable.
   */
  const waitForMerges = Effect.gen(function* () {
    received ??= new Set(
      (yield* records.list).filter(({ incoming }) => incoming).map(({ recordId }) => recordId),
    );
    let waited = Duration.zero;
    for (;;) {
      const before = received.size;
      const waiting = new Map<RecordId, number>();
      for (const recordId of received) {
        const seq = yield* incomingSeq(recordId);
        if (seq === null) {
          received.delete(recordId);
          unmerged.delete(recordId);
        } else if (unmerged.get(recordId) !== seq) waiting.set(recordId, seq);
      }
      if (waiting.size === 0) return;
      if (received.size < before) waited = Duration.zero;
      if (Duration.isGreaterThanOrEqualTo(waited, MERGE_PATIENCE)) {
        return waiting.forEach((seq, recordId) => unmerged.set(recordId, seq));
      }
      yield* Effect.sleep(MERGE_CHECK);
      waited = Duration.sum(waited, MERGE_CHECK);
    }
  });

  const round = Effect.gen(function* () {
    const problems: SyncProblem[] = [];
    const unsynced = new Set<string>();
    const triedBlobs = new Set<BlobId>();
    const triedRecords = new Set<RecordId>();
    const untried = Effect.map(records.listPending, (all) =>
      all.filter((recordId) => !triedRecords.has(recordId)),
    );

    /** Keeps the trouble of one item away from the others. */
    const attempt = (
      item: RecordId | BlobId,
      work: Effect.Effect<SyncProblem | void, RemoteError | StoreError>,
    ): Effect.Effect<SyncProblem | void, Exclude<RemoteError, Rejected> | StoreError> =>
      work.pipe(
        Effect.tap(() => Effect.sync(() => failures.delete(item))),
        Effect.catchTags({
          Rejected: ({ message }) =>
            Effect.succeed<SyncProblem>({ _tag: "Refused", item, message }),
          StoreDamaged: () => Effect.succeed<SyncProblem>({ _tag: "Damaged", item }),
          Offline: (error) => {
            const count = (failures.get(item) ?? 0) + 1;
            failures.set(item, count);
            return count < PATIENCE
              ? Effect.fail(error)
              : Effect.succeed<SyncProblem>({ _tag: "KeepsFailing", item });
          },
        }),
        Effect.tap((problem) => Effect.sync(() => void (problem && problems.push(problem)))),
      );

    const uploadBlobs = Effect.gen(function* () {
      for (const blobId of yield* blobs.listPending) {
        if (triedBlobs.has(blobId)) continue;
        triedBlobs.add(blobId);
        yield* attempt(blobId, uploadBlob(blobId));
      }
    });

    const push = Effect.fnUntraced(function* (
      recordId: RecordId,
    ): Effect.fn.Return<SyncProblem | void, RemoteError | StoreError> {
      // From here on the envelope is fixed. Any image in it was stored earlier, so
      // uploading what is pending now puts every image on the server before its note.
      const job = yield* records.startPush(recordId);
      if (!job) return;
      yield* uploadBlobs;
      const reply = yield* remote
        .push(journalId, recordId, job.baseSeq, job.envelope)
        .pipe(
          within("1 minute"),
          Effect.tapErrorTag("Rejected", () => records.abandonPush(recordId, job.envelope)),
          Effect.catchTag("Rejected", (refusal) =>
            Effect.flatMap(records.get(recordId), (record) =>
              // Edited since, so the newer version may well be accepted.
              sameEnvelope(record?.local ?? job.envelope, job.envelope)
                ? Effect.fail(refusal)
                : Effect.succeed(null),
            ),
          ),
        );
      if (!reply) return void triedRecords.delete(recordId);
      if (reply._tag === "Accepted") return yield* records.settlePush(reply.record);
      if (!reply.current || reply.current.seq <= job.baseSeq) {
        return { _tag: "LostByServer", item: recordId };
      }
      yield* receive([reply.current]);
      // Once merged, it is worth another try.
      triedRecords.delete(recordId);
    });

    return yield* Effect.gen(function* () {
      yield* pull.pipe(
        Effect.catchTag("Rejected", ({ message }) =>
          Effect.sync(() => void problems.push({ _tag: "Refused", item: null, message })),
        ),
      );
      yield* uploadBlobs;
      // Merges give new versions to send. Notes that need none do not wait for them.
      let pending = yield* untried;
      do {
        for (const recordId of pending) {
          triedRecords.add(recordId);
          const problem = yield* attempt(recordId, push(recordId));
          if (problem) unsynced.add(recordId);
        }
        yield* waitForMerges;
        pending = yield* untried;
      } while (pending.length > 0);

      for (const item of unmerged.keys()) {
        problems.push({ _tag: "Unmerged", item });
        unsynced.add(item);
      }
      for (const item of yield* records.damaged) {
        if (!unsynced.has(item)) problems.push({ _tag: "Damaged", item });
        unsynced.add(item);
      }
      return { _tag: "Done", problems, unsynced: unsynced.size } satisfies RoundOutcome;
    }).pipe(
      Effect.catchTags({
        Offline: () => Effect.succeed<RoundOutcome>({ _tag: "Offline" }),
        Unauthorized: () => Effect.succeed<RoundOutcome>({ _tag: "Unauthorized" }),
      }),
      Effect.catch((error) =>
        Effect.succeed<RoundOutcome>(
          isStoreClosed(error)
            ? { _tag: "StoreClosed", error }
            : {
                _tag: "Done",
                problems: [...problems, { _tag: "StoreFailed", error }],
                unsynced: unsynced.size,
              },
        ),
      ),
    );
  });

  return { round, unmerged: unmerged as ReadonlyMap<RecordId, number> };
});
