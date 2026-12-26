import { Effect, PubSub, Stream } from "effect";
import {
  Offline,
  RemoteJournal,
  type BlobId,
  type Envelope,
  type JournalId,
  type RecordId,
  type ServerRecord,
} from "@ichinichi/contracts";

interface Stored {
  record: ServerRecord;
  change: number;
}

export interface MemoryServer {
  readonly remote: RemoteJournal["Service"];
  setOnline(online: boolean): void;
  /** The next push is stored, but its reply never arrives. */
  loseNextReply(): void;
  /** Everything the server has ever been sent, to check what it can see. */
  readonly seen: ReadonlyArray<unknown>;
}

export const makeMemoryServer: Effect.Effect<MemoryServer> = Effect.gen(function* () {
  const journals = new Map<JournalId, Map<RecordId, Stored>>();
  const blobs = new Map<string, Envelope>();
  const bus = yield* PubSub.unbounded<JournalId>();
  const seen: unknown[] = [];
  let changes = 0;
  let online = true;
  let loseReply = false;

  const recordsOf = (journalId: JournalId) => {
    const records = journals.get(journalId) ?? new Map<RecordId, Stored>();
    journals.set(journalId, records);
    return records;
  };
  const blobKey = (journalId: JournalId, blobId: BlobId) => `${journalId}/${blobId}`;
  const request = <A>(answer: () => A) =>
    Effect.suspend(() => (online ? Effect.sync(answer) : Effect.fail(new Offline())));

  const remote = RemoteJournal.of({
    pull: (journalId, after, limit) =>
      request(() => {
        const from = after === null ? 0 : Number(after);
        const later = [...recordsOf(journalId).values()]
          .filter((stored) => stored.change > from)
          .sort((a, b) => a.change - b.change);
        const page = later.slice(0, limit);
        return {
          records: page.map((stored) => stored.record),
          cursor: String(page.at(-1)?.change ?? from),
          hasMore: later.length > page.length,
        };
      }),

    push: Effect.fnUntraced(function* (journalId, recordId, baseSeq, envelope) {
      const outcome = yield* request(() => {
        seen.push({ journalId, recordId, baseSeq, envelope });
        const records = recordsOf(journalId);
        const current = records.get(recordId)?.record ?? null;
        if ((current?.seq ?? 0) !== baseSeq) return { _tag: "Conflict", current } as const;
        const record: ServerRecord = { recordId, seq: baseSeq + 1, envelope };
        records.set(recordId, { record, change: ++changes });
        return { _tag: "Accepted", record } as const;
      });
      if (outcome._tag === "Conflict") return outcome;
      yield* PubSub.publish(bus, journalId);
      if (loseReply) {
        loseReply = false;
        return yield* new Offline();
      }
      return outcome;
    }),

    putBlob: (journalId, blobId, envelope) =>
      request(() => {
        seen.push({ journalId, blobId, envelope });
        blobs.set(blobKey(journalId, blobId), envelope);
      }),
    getBlob: (journalId, blobId) => request(() => blobs.get(blobKey(journalId, blobId)) ?? null),
    changes: (journalId) =>
      Stream.fromPubSub(bus).pipe(
        Stream.filter((changed) => changed === journalId),
        Stream.map(() => undefined),
      ),
  });

  return {
    remote,
    setOnline: (value) => void (online = value),
    loseNextReply: () => void (loseReply = true),
    seen,
  };
});
