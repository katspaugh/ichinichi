import { Effect, Fiber, Result, Stream, type Layer } from "effect";
import { RecordId, RecordStore, type ServerRecord } from "@ichinichi/contracts";
import { describe, expect, it } from "vitest";
import { envelope, runTest } from "./helpers";

const id = RecordId.make("r1");
const server = (seq: number, label = `s${seq}`): ServerRecord => ({
  recordId: id,
  seq,
  envelope: envelope(label),
});

/** Every RecordStore must pass this suite. Each test builds `layer` afresh and empty. */
export function describeRecordStore<E>(name: string, layer: Layer.Layer<RecordStore, E>): void {
  const test = <Failure>(title: string, body: () => Effect.Effect<void, Failure, RecordStore>) =>
    it(title, () => runTest(Effect.suspend(body).pipe(Effect.provide(layer))));

  const read = RecordStore.use((store) => store.get(id));
  const write = Effect.fnUntraced(function* (label: string) {
    const store = yield* RecordStore;
    const local = envelope(label);
    yield* store.writeLocal(id, local, (yield* read)?.revision ?? 0);
    return local;
  });
  const absorb = Effect.gen(function* () {
    const store = yield* RecordStore;
    const record = yield* read;
    if (!record?.incoming) throw new Error("nothing to absorb");
    yield* store.absorbIncoming(id, record.incoming.envelope, record.revision);
  });

  describe(`RecordStore: ${name}`, () => {
    test("starts empty", Effect.fnUntraced(function* () {
      const store = yield* RecordStore;
      expect(yield* read).toBeNull();
      expect(yield* store.list).toEqual([]);
      expect(yield* store.damaged).toEqual([]);
      expect(yield* store.cursor).toBeNull();
    }));

    test("stores a local write and lists it as pending", Effect.fnUntraced(function* () {
      const store = yield* RecordStore;
      const local = yield* write("a");
      expect(yield* read).toMatchObject({ local, base: null, incoming: null });
      expect(yield* store.listPending).toEqual([id]);
    }));

    test("refuses a write based on an old revision", Effect.fnUntraced(function* () {
      const store = yield* RecordStore;
      const first = yield* write("a");
      const error = yield* Effect.flip(store.writeLocal(id, envelope("b"), 0));
      expect(error._tag).toBe("StaleRecord");
      expect((yield* read)?.local).toEqual(first);
    }));

    test("lets only one of two simultaneous writes through", Effect.fnUntraced(function* () {
      const store = yield* RecordStore;
      const outcomes = yield* Effect.all(
        ["a", "b"].map((label) => Effect.result(store.writeLocal(id, envelope(label), 0))),
        { concurrency: "unbounded" },
      );
      expect(outcomes.filter(Result.isSuccess)).toHaveLength(1);
    }));

    test("keeps a server version apart from the local text", Effect.fnUntraced(function* () {
      const store = yield* RecordStore;
      const local = yield* write("mine");
      const theirs = server(1);
      yield* store.receive([theirs], "c1");
      expect(yield* read).toMatchObject({ local, base: null, incoming: theirs });
      expect(yield* store.listPending).toEqual([]);
      expect(yield* store.cursor).toBe("c1");
    }));

    test("absorbs a server version", Effect.fnUntraced(function* () {
      const store = yield* RecordStore;
      const theirs = server(1);
      yield* store.receive([theirs]);
      yield* absorb;
      expect(yield* read).toMatchObject({ local: theirs.envelope, base: theirs, incoming: null });
      expect(yield* store.listPending).toEqual([]);
    }));

    test("refuses to absorb after the record changed", Effect.fnUntraced(function* () {
      const store = yield* RecordStore;
      yield* store.receive([server(1)]);
      const before = yield* read;
      yield* store.receive([server(2)]);
      const error = yield* Effect.flip(
        store.absorbIncoming(id, envelope("x"), before?.revision ?? -1),
      );
      expect(error._tag).toBe("StaleRecord");
      expect((yield* read)?.incoming?.seq).toBe(2);
    }));

    test("ignores repeated and older server versions", Effect.fnUntraced(function* () {
      const store = yield* RecordStore;
      const second = server(2);
      yield* store.receive([second]);
      yield* store.receive([server(1), server(2, "forged")]);
      expect((yield* read)?.incoming).toEqual(second);
      yield* absorb;
      yield* store.receive([server(1), second]);
      expect((yield* read)?.incoming).toBeNull();
    }));

    test("sends the same envelope again until the outcome is known", Effect.fnUntraced(function* () {
      const store = yield* RecordStore;
      const first = yield* write("a");
      expect(yield* store.startPush(id)).toEqual({ recordId: id, baseSeq: 0, envelope: first });
      yield* write("b");
      expect((yield* store.startPush(id))?.envelope).toEqual(first);
    }));

    test("sends what the user has now once an older version was refused", Effect.fnUntraced(function* () {
      const store = yield* RecordStore;
      const refused = yield* write("a");
      yield* store.startPush(id);
      const second = yield* write("b");
      yield* store.abandonPush(id, envelope("another one"));
      expect((yield* store.startPush(id))?.envelope).toEqual(refused);
      yield* store.abandonPush(id, refused);
      expect(yield* read).toMatchObject({ local: second, base: null, inFlight: null });
      expect((yield* store.startPush(id))?.envelope).toEqual(second);
      yield* store.abandonPush(RecordId.make("none"), refused);
    }));

    test("keeps an edit made during a push pending", Effect.fnUntraced(function* () {
      const store = yield* RecordStore;
      const first = yield* write("a");
      yield* store.startPush(id);
      const second = yield* write("b");
      const accepted = { recordId: id, seq: 1, envelope: first };
      yield* store.settlePush(accepted);
      expect(yield* read).toMatchObject({ local: second, base: accepted });
      expect(yield* store.startPush(id)).toEqual({ recordId: id, baseSeq: 1, envelope: second });
    }));

    test("recognises its own write after a lost reply", Effect.fnUntraced(function* () {
      const store = yield* RecordStore;
      const first = yield* write("a");
      yield* store.startPush(id);
      const second = yield* write("b");
      const echoed = { recordId: id, seq: 1, envelope: first };
      yield* store.receive([echoed]);
      expect(yield* read).toMatchObject({
        local: second,
        base: echoed,
        incoming: null,
        inFlight: null,
      });
    }));

    test("keeps a newer server version that arrives before the reply", Effect.fnUntraced(function* () {
      const store = yield* RecordStore;
      const first = yield* write("a");
      yield* store.startPush(id);
      const newer = server(2);
      yield* store.receive([newer]);
      yield* store.settlePush({ recordId: id, seq: 1, envelope: first });
      expect(yield* read).toMatchObject({ base: { seq: 1 }, incoming: newer });
    }));

    test("has nothing to push for clean, unmerged or unknown records", Effect.fnUntraced(function* () {
      const store = yield* RecordStore;
      expect(yield* store.startPush(RecordId.make("none"))).toBeNull();
      yield* store.receive([server(1)]);
      expect(yield* store.startPush(id)).toBeNull();
      yield* absorb;
      expect(yield* store.startPush(id)).toBeNull();
    }));

    test("announces changes", Effect.fnUntraced(function* () {
      const store = yield* RecordStore;
      const next = yield* store.changes.pipe(
        Stream.take(1),
        Stream.runCollect,
        Effect.forkChild({ startImmediately: true }),
      );
      yield* write("a");
      expect([...(yield* Fiber.join(next))]).toEqual([id]);
    }));
  });
}
