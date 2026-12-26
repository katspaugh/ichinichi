import { Effect } from "effect";
import type { JournalId, RecordStore, RemoteJournal, StoreError } from "@ichinichi/contracts";

/**
 * One plain pull and push, to test the journal before the real engine exists.
 * Remote failures end the round, as going offline would.
 */
export const syncOnce = (
  store: RecordStore["Service"],
  remote: RemoteJournal["Service"],
  journalId: JournalId,
): Effect.Effect<void, StoreError> =>
  Effect.gen(function* () {
    for (let hasMore = true; hasMore; ) {
      const page = yield* remote.pull(journalId, yield* store.cursor, 2);
      yield* store.receive(page.records, page.cursor);
      hasMore = page.hasMore;
    }
    for (const recordId of yield* store.listPending) {
      const job = yield* store.startPush(recordId);
      if (!job) continue;
      const reply = yield* remote.push(journalId, recordId, job.baseSeq, job.envelope);
      if (reply._tag === "Accepted") yield* store.settlePush(reply.record);
      else if (reply.current) yield* store.receive([reply.current]);
    }
  }).pipe(Effect.catchTag(["Offline", "Unauthorized", "Rejected"], () => Effect.void));
