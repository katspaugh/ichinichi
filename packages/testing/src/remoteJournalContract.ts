import { Effect, type Scope } from "effect";
import { BlobId, RecordId, type JournalId, type RemoteJournal } from "@ichinichi/contracts";
import { describe, expect, it } from "vitest";
import { envelope, runTest } from "./helpers";

interface Connections {
  a: RemoteJournal["Service"];
  b: RemoteJournal["Service"];
  journalId: JournalId;
}

/** Every RemoteJournal must pass this suite. */
export function describeRemoteJournal<E>(
  name: string,
  /** Two connections of one account, and a new empty journal. */
  connect: Effect.Effect<Connections, E, Scope.Scope>,
): void {
  const test = <Failure>(
    title: string,
    body: (connections: Connections) => Effect.Effect<void, Failure>,
  ) => it(title, () => runTest(Effect.flatMap(connect, body)));
  const [r1, r2, r3] = ["r1", "r2", "r3"].map((id) => RecordId.make(id));

  describe(`RemoteJournal: ${name}`, () => {
    test("returns to one device what another pushed", Effect.fnUntraced(function* ({ a, b, journalId }) {
      const sealed = envelope("x");
      const record = { recordId: r1, seq: 1, envelope: sealed };
      expect(yield* a.push(journalId, r1, 0, sealed)).toEqual({ _tag: "Accepted", record });
      expect(yield* b.pull(journalId, null, 10)).toMatchObject({ records: [record], hasMore: false });
    }));

    test("reports a conflict and keeps the stored version", Effect.fnUntraced(function* ({ a, b, journalId }) {
      const first = envelope("first");
      yield* a.push(journalId, r1, 0, first);
      expect(yield* b.push(journalId, r1, 0, envelope("second"))).toEqual({
        _tag: "Conflict",
        current: { recordId: r1, seq: 1, envelope: first },
      });
      expect((yield* a.pull(journalId, null, 10)).records[0].envelope).toEqual(first);
    }));

    test("reports a conflict for a record it does not have", Effect.fnUntraced(function* ({ a, journalId }) {
      expect(yield* a.push(journalId, r1, 4, envelope())).toEqual({ _tag: "Conflict", current: null });
    }));

    test("accepts exactly one of two simultaneous pushes", Effect.fnUntraced(function* ({ a, b, journalId }) {
      const replies = yield* Effect.all(
        [a.push(journalId, r1, 0, envelope("a")), b.push(journalId, r1, 0, envelope("b"))],
        { concurrency: "unbounded" },
      );
      expect(replies.map((reply) => reply._tag).sort()).toEqual(["Accepted", "Conflict"]);
    }));

    test("pages through every change without gaps", Effect.fnUntraced(function* ({ a, b, journalId }) {
      for (const recordId of [r1, r2, r3]) yield* a.push(journalId, recordId, 0, envelope());
      const first = yield* b.pull(journalId, null, 2);
      expect(first.records.map((record) => record.recordId)).toEqual([r1, r2]);
      expect(first.hasMore).toBe(true);
      const second = yield* b.pull(journalId, first.cursor, 2);
      expect(second.records.map((record) => record.recordId)).toEqual([r3]);
      expect(second.hasMore).toBe(false);
      expect((yield* b.pull(journalId, second.cursor, 2)).records).toEqual([]);
    }));

    test("returns a record again after it changes", Effect.fnUntraced(function* ({ a, b, journalId }) {
      yield* a.push(journalId, r1, 0, envelope());
      const { cursor } = yield* b.pull(journalId, null, 10);
      yield* a.push(journalId, r1, 1, envelope());
      expect((yield* b.pull(journalId, cursor, 10)).records).toMatchObject([{ seq: 2 }]);
    }));

    test("stores blobs and tolerates repeated uploads", Effect.fnUntraced(function* ({ a, b, journalId }) {
      const blobId = BlobId.make("11111111-1111-4111-8111-111111111111");
      const sealed = envelope("image");
      expect(yield* a.getBlob(journalId, blobId)).toBeNull();
      yield* a.putBlob(journalId, blobId, sealed);
      yield* a.putBlob(journalId, blobId, sealed);
      expect(yield* b.getBlob(journalId, blobId)).toEqual(sealed);
    }));
  });
}
