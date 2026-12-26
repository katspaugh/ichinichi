import { Context, Deferred, Effect, Exit, Layer, Queue, Scope, Stream, SubscriptionRef } from "effect";
import { TestClock } from "effect/testing";
import {
  BlobId,
  Offline,
  RecordId,
  RecordStore,
  Rejected,
  StoreFull,
  Unauthorized,
  type RemoteJournal,
} from "@ichinichi/contracts";
import { envelope, makeMemoryServer, MemoryRecordStore } from "@ichinichi/testing";
import { describe, expect, it } from "vitest";
import { SyncLock } from "../src/index";
import { journalId, makeBlobStore, runOnTestClock, settle, startEngine } from "./support";

const [r1, r2, r3] = ["r1", "r2", "r3"].map((id) => RecordId.make(id));
const [b1, b2] = ["b1", "b2"].map((id) => BlobId.make(id));
type Remote = RemoteJournal["Service"];

const setup = Effect.gen(function* () {
  const server = yield* makeMemoryServer;
  const services = yield* Layer.build(MemoryRecordStore.layer);
  const records = Context.get(services, RecordStore);
  const blobs = yield* makeBlobStore;
  /** Requests in the order the server got them. */
  const log: string[] = [];
  const remote: Remote = {
    ...server.remote,
    pull: (...args) => Effect.suspend(() => (log.push("pull"), server.remote.pull(...args))),
    push: (...args) =>
      Effect.suspend(() => (log.push(`push ${args[1]}`), server.remote.push(...args))),
    putBlob: (...args) =>
      Effect.suspend(() => (log.push(`blob ${args[1]}`), server.remote.putBlob(...args))),
  };
  const write = Effect.fnUntraced(function* (recordId: RecordId) {
    const record = yield* records.get(recordId);
    const local = envelope(recordId);
    yield* records.writeLocal(recordId, local, record?.revision ?? 0);
    return local;
  });
  const stored = Effect.map(server.remote.pull(journalId, null, 100), (page) => page.records);
  return { server, records, blobs, remote, log, write, stored };
});
type Setup = Effect.Success<typeof setup>;

const test = <E>(title: string, body: (context: Setup) => Effect.Effect<void, E, Scope.Scope>) =>
  it(title, () => runOnTestClock(Effect.flatMap(setup, body)));

describe("a round", () => {
  test("sends what is pending and receives what is new", Effect.fnUntraced(function* (context) {
    const theirs = envelope("theirs");
    yield* context.server.remote.push(journalId, r2, 0, theirs);
    const mine = yield* context.write(r1);
    const engine = yield* startEngine(context);
    yield* engine.syncNow;
    expect(yield* context.stored).toMatchObject([
      { recordId: r2, envelope: theirs },
      { recordId: r1, envelope: mine },
    ]);
    expect((yield* context.records.get(r2))?.incoming?.envelope).toEqual(theirs);
    expect(yield* context.records.listPending).toEqual([]);
    expect(yield* SubscriptionRef.get(engine.status)).toEqual({ _tag: "Idle", problems: [] });
  }));

  test("uploads blobs before records", Effect.fnUntraced(function* (context) {
    yield* context.blobs.put(b1, envelope(), false);
    yield* context.write(r1);
    const engine = yield* startEngine(context);
    yield* engine.syncNow;
    expect(context.log.slice(0, 3)).toEqual(["pull", "blob b1", "push r1"]);
    expect(yield* context.blobs.listPending).toEqual([]);
  }));

  test("uploads an image pasted during the round before the note that shows it", Effect.fnUntraced(function* (context) {
    yield* context.write(r1);
    yield* context.write(r2);
    let pasted = false;
    const remote: Remote = {
      ...context.remote,
      push: (...args) =>
        Effect.gen(function* () {
          if (!pasted) {
            pasted = true;
            yield* Effect.orDie(context.blobs.put(b2, envelope(), false));
            yield* Effect.orDie(context.write(r2));
          }
          return yield* context.remote.push(...args);
        }),
    };
    const engine = yield* startEngine({ ...context, remote });
    yield* engine.syncNow;
    expect(context.log.slice(0, 4)).toEqual(["pull", "push r1", "blob b2", "push r2"]);
  }));

  test("sends an edit made during its own push afterwards", Effect.fnUntraced(function* (context) {
    yield* context.write(r1);
    let edits = 1;
    const remote: Remote = {
      ...context.remote,
      push: (...args) =>
        Effect.andThen(
          Effect.suspend(() => (edits-- > 0 ? Effect.orDie(context.write(r1)) : Effect.void)),
          context.remote.push(...args),
        ),
    };
    const engine = yield* startEngine({ ...context, remote });
    yield* engine.syncNow;
    const [record] = yield* context.stored;
    expect(record).toMatchObject({ seq: 2, envelope: (yield* context.records.get(r1))?.local });
  }));

  test("pulls every page", Effect.fnUntraced(function* (context) {
    const ids = Array.from({ length: 250 }, (_, index) => RecordId.make(`n${index}`));
    for (const id of ids) yield* context.server.remote.push(journalId, id, 0, envelope());
    const engine = yield* startEngine(context);
    yield* engine.syncNow;
    expect(yield* context.records.list).toHaveLength(250);
  }));

  test("does not follow a server that repeats one page for ever", Effect.fnUntraced(function* (context) {
    yield* context.write(r1);
    const remote: Remote = {
      ...context.remote,
      pull: () => Effect.succeed({ records: [], cursor: "7", hasMore: true }),
    };
    const engine = yield* startEngine({ ...context, remote });
    yield* engine.syncNow;
    expect(yield* SubscriptionRef.get(engine.status)).toMatchObject({
      _tag: "Idle",
      problems: [{ _tag: "Refused", item: null }],
    });
    expect(yield* context.stored).toHaveLength(1);
  }));
});

describe("trouble with one item", () => {
  test("reports a refused record or blob and still sends the others", Effect.fnUntraced(function* (context) {
    yield* context.blobs.put(b1, envelope(), false);
    yield* context.blobs.put(b2, envelope(), false);
    for (const id of [r1, r2, r3]) yield* context.write(id);
    const refuse = Effect.fail(new Rejected({ message: "too large" }));
    const remote: Remote = {
      ...context.remote,
      push: (...args) => (args[1] === r2 ? refuse : context.remote.push(...args)),
      putBlob: (...args) => (args[1] === b1 ? refuse : context.remote.putBlob(...args)),
    };
    const engine = yield* startEngine({ ...context, remote });
    yield* engine.syncNow;
    expect((yield* context.stored).map(({ recordId }) => recordId)).toEqual([r1, r3]);
    expect(yield* context.blobs.listPending).toEqual([b1]);
    expect(yield* SubscriptionRef.get(engine.status)).toEqual({
      _tag: "Idle",
      problems: [
        { _tag: "Refused", item: b1, message: "too large" },
        { _tag: "Refused", item: r2, message: "too large" },
      ],
    });
  }));

  test("moves on after a few rounds when one item breaks the server", Effect.fnUntraced(function* (context) {
    yield* context.blobs.put(b1, envelope(), false);
    for (const id of [r1, r2]) yield* context.write(id);
    const remote: Remote = {
      ...context.remote,
      push: (...args) =>
        args[1] === r1 ? Effect.fail(new Offline()) : context.remote.push(...args),
      putBlob: () => Effect.fail(new Offline()),
    };
    const engine = yield* startEngine({ ...context, remote });
    yield* engine.syncNow;
    expect(yield* context.stored).toEqual([]);
    yield* TestClock.adjust("2 minutes");
    expect((yield* context.stored).map(({ recordId }) => recordId)).toEqual([r2]);
    expect(yield* SubscriptionRef.get(engine.status)).toEqual({
      _tag: "Idle",
      problems: [
        { _tag: "KeepsFailing", item: b1 },
        { _tag: "KeepsFailing", item: r1 },
      ],
    });
  }));

  test("reports a record the server lost, keeps it, and does not hammer", Effect.fnUntraced(function* (context) {
    const first = yield* context.write(r1);
    yield* context.records.startPush(r1);
    yield* context.records.settlePush({ recordId: r1, seq: 5, envelope: first });
    const second = yield* context.write(r1);
    const engine = yield* startEngine(context);
    yield* engine.syncNow;
    expect(yield* SubscriptionRef.get(engine.status)).toEqual({
      _tag: "Idle",
      problems: [{ _tag: "LostByServer", item: r1 }],
    });
    expect((yield* context.records.get(r1))?.local).toEqual(second);
    context.log.length = 0;
    yield* TestClock.adjust("4 minutes");
    expect(context.log).toEqual([]);
  }));

  test("reports a full or broken store and tries again later", Effect.fnUntraced(function* (context) {
    yield* context.server.remote.push(journalId, r1, 0, envelope());
    let broken: "full" | "crash" | null = "full";
    const records = {
      ...context.records,
      receive: (...args: Parameters<typeof context.records.receive>) => {
        if (broken === "full") return Effect.fail(new StoreFull());
        return broken ? Effect.die("bug") : context.records.receive(...args);
      },
    };
    const engine = yield* startEngine({ ...context, records });
    yield* engine.syncNow;
    expect(yield* SubscriptionRef.get(engine.status)).toMatchObject({
      problems: [{ _tag: "StoreFailed", error: { _tag: "StoreFull" } }],
    });
    broken = "crash";
    yield* engine.syncNow;
    expect(yield* SubscriptionRef.get(engine.status)).toMatchObject({
      problems: [{ _tag: "Crashed" }],
    });
    broken = null;
    yield* TestClock.adjust("5 minutes");
    expect(yield* SubscriptionRef.get(engine.status)).toEqual({ _tag: "Idle", problems: [] });
    expect(yield* context.records.list).toHaveLength(1);
  }));
});

describe("without anyone asking", () => {
  test("sends an edit and hears of changes by other devices", Effect.fnUntraced(function* (context) {
    const engine = yield* startEngine(context);
    yield* engine.syncNow;
    yield* context.write(r1);
    yield* settle;
    expect(yield* context.stored).toHaveLength(1);
    yield* context.server.remote.push(journalId, r2, 0, envelope());
    yield* settle;
    expect((yield* context.records.get(r2))?.incoming?.seq).toBe(1);
  }));

  test("finds changes even if every hint is lost", Effect.fnUntraced(function* (context) {
    const remote: Remote = { ...context.remote, changes: () => Stream.fail(new Offline()) };
    const engine = yield* startEngine({ ...context, remote });
    yield* engine.syncNow;
    yield* context.server.remote.push(journalId, r1, 0, envelope());
    yield* TestClock.adjust("5 minutes");
    expect(yield* context.records.get(r1)).not.toBeNull();
  }));

  test("is quiet when there is nothing to do", Effect.fnUntraced(function* (context) {
    yield* context.write(r1);
    const engine = yield* startEngine(context);
    yield* engine.syncNow;
    context.log.length = 0;
    yield* TestClock.adjust("1 hour");
    expect(context.log.length).toBeLessThanOrEqual(13);
    expect(new Set(context.log)).toEqual(new Set(["pull"]));
  }));
});

describe("without a connection", () => {
  test("waits longer and longer, then catches up", Effect.fnUntraced(function* (context) {
    context.server.setOnline(false);
    yield* context.write(r1);
    const engine = yield* startEngine(context);
    yield* engine.syncNow;
    expect(yield* SubscriptionRef.get(engine.status)).toEqual({ _tag: "Waiting", failures: 1 });
    const attempts: number[] = [];
    for (let minute = 0; minute < 60; minute++) {
      context.log.length = 0;
      yield* TestClock.adjust("1 minute");
      attempts.push(context.log.length);
    }
    expect(attempts[0]).toBeGreaterThanOrEqual(4);
    const lastHalfHour = attempts.slice(30).reduce((sum, count) => sum + count, 0);
    expect(lastHalfHour).toBeGreaterThanOrEqual(5);
    expect(lastHalfHour).toBeLessThanOrEqual(13);
    context.server.setOnline(true);
    yield* TestClock.adjust("5 minutes");
    expect(yield* context.stored).toHaveLength(1);
    expect(yield* SubscriptionRef.get(engine.status)).toEqual({ _tag: "Idle", problems: [] });
  }));

  test("gives up on a request that never answers", Effect.fnUntraced(function* (context) {
    let hang = true;
    const remote: Remote = {
      ...context.remote,
      pull: (...args) => Effect.suspend(() => (hang ? Effect.never : context.remote.pull(...args))),
    };
    const engine = yield* startEngine({ ...context, remote });
    yield* TestClock.adjust("61 seconds");
    expect((yield* SubscriptionRef.get(engine.status))._tag).not.toBe("Idle");
    hang = false;
    yield* TestClock.adjust("2 minutes");
    expect((yield* SubscriptionRef.get(engine.status))._tag).toBe("Idle");
  }));

  test("stops when the session ended, and goes on when asked", Effect.fnUntraced(function* (context) {
    let signedIn = false;
    const remote: Remote = {
      ...context.remote,
      pull: (...args) =>
        Effect.andThen(
          context.remote.pull(...args),
          Effect.suspend(() =>
            signedIn ? context.server.remote.pull(...args) : Effect.fail(new Unauthorized()),
          ),
        ),
    };
    const engine = yield* startEngine({ ...context, remote });
    yield* engine.syncNow;
    expect(yield* SubscriptionRef.get(engine.status)).toEqual({ _tag: "SignedOut" });
    context.log.length = 0;
    yield* context.write(r1);
    yield* TestClock.adjust("1 day");
    expect(context.log).toEqual([]);
    signedIn = true;
    yield* engine.syncNow;
    expect(yield* context.stored).toHaveLength(1);
  }));
});

describe("several tabs", () => {
  /** One lock for all tabs. `steal` takes it from whoever holds it. */
  const makeSharedLock = Effect.gen(function* () {
    const free = yield* Queue.unbounded<void>();
    yield* Queue.offer(free, undefined);
    let holder = yield* Deferred.make<void>();
    const lock = Layer.succeed(
      SyncLock,
      SyncLock.of({
        acquire: Effect.gen(function* () {
          yield* Effect.acquireRelease(Queue.take(free), () => Queue.offer(free, undefined), {
            interruptible: true,
          });
          holder = yield* Deferred.make<void>();
          return { lost: Deferred.await(holder) };
        }),
      }),
    );
    return { lock, steal: Effect.suspend(() => Deferred.succeed(holder, undefined)) };
  });

  test("only one talks to the server, and another takes over when it closes", Effect.fnUntraced(function* (context) {
    const { lock } = yield* makeSharedLock;
    const firstTab = yield* Scope.make();
    const first = yield* startEngine({ ...context, lock }).pipe(Scope.provide(firstTab));
    yield* first.syncNow;
    const second = yield* startEngine({ ...context, lock });
    yield* second.syncNow;
    expect(yield* SubscriptionRef.get(second.status)).toEqual({ _tag: "Standby" });
    context.log.length = 0;
    yield* context.write(r1);
    yield* settle;
    expect(context.log.filter((entry) => entry === "push r1")).toHaveLength(1);
    yield* Scope.close(firstTab, Exit.void);
    yield* settle;
    yield* context.write(r2);
    yield* settle;
    expect(yield* SubscriptionRef.get(second.status)).toEqual({ _tag: "Idle", problems: [] });
    expect(yield* context.stored).toHaveLength(2);
  }));

  test("steps back when the lock is taken away, then queues for it again", Effect.fnUntraced(function* (context) {
    const { lock, steal } = yield* makeSharedLock;
    const engine = yield* startEngine({ ...context, lock });
    yield* engine.syncNow;
    const seen: string[] = [];
    yield* SubscriptionRef.changes(engine.status).pipe(
      Stream.runForEach(({ _tag }) => Effect.sync(() => void seen.push(_tag))),
      Effect.forkScoped({ startImmediately: true }),
    );
    yield* steal;
    yield* settle;
    expect(seen).toEqual(["Idle", "Standby", "Syncing", "Idle"]);
  }));
});
