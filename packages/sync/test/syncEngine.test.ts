import { Context, Effect, Exit, Fiber, Layer, Queue, Scope, Stream, SubscriptionRef } from "effect";
import { TestClock } from "effect/testing";
import {
  BlobId,
  Offline,
  RecordId,
  RecordStore,
  Rejected,
  sameEnvelope,
  StoreBlocked,
  StoreDamaged,
  StoreFull,
  StoreOutdated,
  Unauthorized,
  type Envelope,
  type RemoteJournal,
} from "@ichinichi/contracts";
import { envelope, makeMemoryServer, MemoryRecordStore } from "@ichinichi/testing";
import { describe, expect, it } from "vitest";
import { SyncLock, type SyncEngine, type SyncState } from "../src/index";
import { journalId, makeBlobStore, runOnTestClock, settle, startEngine } from "./support";

const [r1, r2, r3] = ["r1", "r2", "r3"].map((id) => RecordId.make(id));
const [b1, b2] = ["b1", "b2"].map((id) => BlobId.make(id));
type Remote = RemoteJournal["Service"];
const clean = { _tag: "Idle", problems: [], unsynced: 0 };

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
  /** What the journal does with records this device has not edited, until the scope closes. */
  const mergeEverything = records.changes.pipe(
    Stream.runForEach(
      Effect.fnUntraced(function* (recordId) {
        const record = yield* records.get(recordId);
        if (!record?.incoming) return;
        yield* records.absorbIncoming(recordId, record.incoming.envelope, record.revision);
      }),
    ),
    Effect.forkScoped({ startImmediately: true }),
  );
  const stored = Effect.map(server.remote.pull(journalId, null, 100), (page) => page.records);
  return { server, records, blobs, remote, log, write, mergeEverything, stored };
});
type Setup = Effect.Success<typeof setup>;

const test = <E>(title: string, body: (context: Setup) => Effect.Effect<void, E, Scope.Scope>) =>
  it(title, () => runOnTestClock(Effect.flatMap(setup, body)));

test.each =
  <A>(cases: ReadonlyArray<A>) =>
  <E>(
    title: string,
    body: (value: A) => (context: Setup) => Effect.Effect<void, E, Scope.Scope>,
  ) =>
    it.each(cases)(title, (value) => runOnTestClock(Effect.flatMap(setup, body(value))));

describe("a round", () => {
  test("sends what is pending and receives what is new", Effect.fnUntraced(function* (context) {
    const theirs = envelope("theirs");
    yield* context.server.remote.push(journalId, r2, 0, theirs);
    const mine = yield* context.write(r1);
    yield* context.mergeEverything;
    const engine = yield* startEngine(context);
    yield* engine.syncNow;
    expect(yield* context.stored).toMatchObject([
      { recordId: r2, envelope: theirs },
      { recordId: r1, envelope: mine },
    ]);
    expect((yield* context.records.get(r2))?.local).toEqual(theirs);
    expect(yield* context.records.listPending).toEqual([]);
    expect(yield* SubscriptionRef.get(engine.status)).toEqual(clean);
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
    yield* context.mergeEverything;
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
  test("sends the next version of a refused record", Effect.fnUntraced(function* (context) {
    const refused = yield* context.write(r1);
    const remote: Remote = {
      ...context.remote,
      push: (...args) =>
        sameEnvelope(args[3], refused)
          ? Effect.fail(new Rejected({ message: "too large" }))
          : context.remote.push(...args),
    };
    const engine = yield* startEngine({ ...context, remote });
    yield* engine.syncNow;
    expect(yield* SubscriptionRef.get(engine.status)).toMatchObject({ unsynced: 1 });
    const shorter = yield* context.write(r1);
    yield* settle;
    expect(yield* context.stored).toMatchObject([{ recordId: r1, envelope: shorter }]);
    expect(yield* SubscriptionRef.get(engine.status)).toEqual(clean);
  }));

  test("sends an edit made while an older version is being refused, in the same round", Effect.fnUntraced(function* (context) {
    yield* context.write(r1);
    let edit: Envelope | null = null;
    const remote: Remote = {
      ...context.remote,
      push: (...args) =>
        edit
          ? context.remote.push(...args)
          : context.write(r1).pipe(
              Effect.orDie,
              Effect.flatMap((written) => {
                edit = written;
                return Effect.fail(new Rejected({ message: "too large" }));
              }),
            ),
    };
    const engine = yield* startEngine({ ...context, remote });
    yield* engine.syncNow;
    expect(yield* context.stored).toMatchObject([{ recordId: r1, envelope: edit }]);
  }));

  test("does not send a refused record again and again", Effect.fnUntraced(function* (context) {
    yield* context.write(r1);
    let tries = 0;
    const remote: Remote = {
      ...context.remote,
      push: () => Effect.suspend(() => (tries++, Effect.fail(new Rejected({ message: "no" })))),
    };
    const engine = yield* startEngine({ ...context, remote });
    yield* engine.syncNow;
    const before = tries;
    yield* settle;
    expect(tries).toBe(before);
    expect(before).toBeLessThanOrEqual(2);
  }));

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
      unsynced: 1,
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
      unsynced: 1,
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
      unsynced: 1,
    });
    expect((yield* context.records.get(r1))?.local).toEqual(second);
    context.log.length = 0;
    yield* TestClock.adjust("4 minutes");
    expect(context.log).toEqual([]);
  }));

  test("reports a full or broken store and tries again later", Effect.fnUntraced(function* (context) {
    yield* context.server.remote.push(journalId, r1, 0, envelope());
    yield* context.mergeEverything;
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
    expect(yield* SubscriptionRef.get(engine.status)).toEqual(clean);
    expect(yield* context.records.list).toHaveLength(1);
  }));
});

describe("a clean state means that everything is in step", () => {
  /** Asks for a sync and lets enough time pass for it. */
  const sync = (engine: SyncEngine["Service"]) =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(engine.syncNow);
      yield* settle.pipe(Effect.repeat({ times: 3 }));
      yield* Fiber.join(fiber);
      return yield* SubscriptionRef.get(engine.status);
    });

  test("so a version nobody can open is counted, until it is merged", Effect.fnUntraced(function* (context) {
    const mine = yield* context.write(r1);
    yield* context.server.remote.push(journalId, r1, 0, envelope("unreadable"));
    yield* context.write(r2);
    const engine = yield* startEngine(context);
    const states: SyncState[] = [];
    yield* SubscriptionRef.changes(engine.status).pipe(
      Stream.runForEach((state) => Effect.sync(() => void states.push(state))),
      Effect.forkScoped({ startImmediately: true }),
    );
    const stuck = { _tag: "Idle", problems: [{ _tag: "Unmerged", item: r1 }], unsynced: 1 };
    expect(yield* sync(engine)).toEqual(stuck);
    expect((yield* context.stored).map(({ recordId }) => recordId)).toEqual([r1, r2]);
    yield* TestClock.adjust("1 hour");
    expect(yield* sync(engine)).toEqual(stuck);
    expect(states).not.toContainEqual(clean);

    const record = yield* context.records.get(r1);
    expect(record?.local).toEqual(mine);
    yield* context.records.absorbIncoming(r1, envelope("merged"), record?.revision ?? 0);
    yield* settle;
    expect(yield* SubscriptionRef.get(engine.status)).toEqual(clean);
    expect((yield* context.records.get(r1))?.base?.seq).toBe(2);
  }));

  test("and it becomes clean even if the merge leaves nothing to send", Effect.fnUntraced(function* (context) {
    yield* context.server.remote.push(journalId, r1, 0, envelope("unreadable"));
    const engine = yield* startEngine(context);
    expect(yield* sync(engine)).toMatchObject({ unsynced: 1 });
    yield* context.mergeEverything;
    const record = yield* context.records.get(r1);
    if (!record?.incoming) throw new Error("nothing to merge");
    yield* context.records.absorbIncoming(r1, record.incoming.envelope, record.revision);
    yield* settle;
    expect(yield* SubscriptionRef.get(engine.status)).toEqual(clean);
  }));

  test("while ordinary merges never show as a problem, even slow ones", Effect.fnUntraced(function* (context) {
    const ids = Array.from({ length: 5 }, (_, index) => RecordId.make(`n${index}`));
    for (const id of ids) yield* context.server.remote.push(journalId, id, 0, envelope());
    yield* context.records.changes.pipe(
      Stream.runForEach(
        Effect.fnUntraced(function* (recordId) {
          const record = yield* context.records.get(recordId);
          if (!record?.incoming) return;
          yield* Effect.sleep("8 seconds");
          yield* context.records.absorbIncoming(recordId, record.incoming.envelope, record.revision);
        }),
      ),
      Effect.forkScoped({ startImmediately: true }),
    );
    const engine = yield* startEngine(context);
    const idle: SyncState[] = [];
    yield* SubscriptionRef.changes(engine.status).pipe(
      Stream.filter(({ _tag }) => _tag === "Idle"),
      Stream.runForEach((state) => Effect.sync(() => void idle.push(state))),
      Effect.forkScoped({ startImmediately: true }),
    );
    yield* settle.pipe(Effect.repeat({ times: 12 }));
    expect(idle.length).toBeGreaterThan(0);
    for (const state of idle) expect(state).toEqual(clean);
  }));

  test("so a damaged record is counted, and the others still sync", Effect.fnUntraced(function* (context) {
    for (const id of [r1, r2, r3]) yield* context.write(id);
    let isDamaged = true;
    const failing = new StoreDamaged({ id: r2 });
    const records = {
      ...context.records,
      get: (id: RecordId) => (isDamaged && id === r2 ? Effect.fail(failing) : context.records.get(id)),
      startPush: (id: RecordId) =>
        Effect.suspend(() =>
          isDamaged && id === r2 ? Effect.fail(failing) : context.records.startPush(id),
        ),
      damaged: Effect.sync(() => (isDamaged ? [r2] : [])),
    };
    const engine = yield* startEngine({ ...context, records });
    const hurt = { _tag: "Idle", problems: [{ _tag: "Damaged", item: r2 }], unsynced: 1 };
    expect(yield* sync(engine)).toEqual(hurt);
    expect((yield* context.stored).map(({ recordId }) => recordId)).toEqual([r1, r3]);
    context.log.length = 0;
    yield* TestClock.adjust("4 minutes");
    expect(context.log).toEqual([]);
    isDamaged = false;
    expect(yield* sync(engine)).toEqual(clean);
  }));

  test("even if it was damaged after everything had synced", Effect.fnUntraced(function* (context) {
    yield* context.write(r1);
    let damaged: string[] = [];
    // The store leaves such a record out of `listPending`, so nothing trips over it.
    const records = { ...context.records, damaged: Effect.sync(() => damaged) };
    const engine = yield* startEngine({ ...context, records });
    expect(yield* sync(engine)).toEqual(clean);
    damaged = [r1];
    yield* TestClock.adjust("6 minutes");
    expect(yield* SubscriptionRef.get(engine.status)).toEqual({
      _tag: "Idle",
      problems: [{ _tag: "Damaged", item: r1 }],
      unsynced: 1,
    });
    damaged = [];
    yield* TestClock.adjust("6 minutes");
    expect(yield* SubscriptionRef.get(engine.status)).toEqual(clean);
  }));

  test("and a waiting image whose bytes are gone is reported", Effect.fnUntraced(function* (context) {
    yield* context.blobs.put(b1, envelope(), false);
    const blobs = { ...context.blobs, get: () => Effect.succeed(null) };
    const engine = yield* startEngine({ ...context, blobs });
    expect(yield* sync(engine)).toMatchObject({ problems: [{ _tag: "Damaged", item: b1 }] });
  }));

  test("and a stuck version does not hold up other notes", Effect.fnUntraced(function* (context) {
    yield* context.server.remote.push(journalId, r1, 0, envelope("unreadable"));
    yield* context.write(r2);
    yield* startEngine(context);
    yield* TestClock.adjust("1 second");
    expect((yield* context.stored).map(({ recordId }) => recordId)).toEqual([r1, r2]);
  }));

  test.each([new StoreOutdated(), new StoreBlocked()])("and it stops when the whole store is closed: $_tag", (error) =>
    Effect.fnUntraced(function* (context) {
      let isClosed = true;
      const records = {
        ...context.records,
        cursor: Effect.suspend(() => (isClosed ? Effect.fail(error) : context.records.cursor)),
      };
      const engine = yield* startEngine({ ...context, records });
      expect(yield* sync(engine)).toEqual({ _tag: "Stopped", error });
      yield* context.write(r1);
      yield* TestClock.adjust("1 day");
      expect(context.log).toEqual([]);
      isClosed = false;
      expect(yield* sync(engine)).toEqual(clean);
    }),
  );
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

  const pushes = ({ log }: Setup) => log.filter((entry) => entry === "push r1").length;
  /** A letter every 200 milliseconds, each of which is stored at once. */
  const type = Effect.fnUntraced(function* ({ write }: Setup, letters: number) {
    for (let letter = 0; letter < letters; letter++) {
      yield* write(r1);
      yield* TestClock.adjust("200 millis");
    }
  });

  test("sends what is typed after a pause, not letter by letter", Effect.fnUntraced(function* (context) {
    const engine = yield* startEngine(context);
    yield* engine.syncNow;
    context.log.length = 0;
    yield* type(context, 50);
    expect(context.log).toEqual([]);
    expect(yield* SubscriptionRef.get(engine.status)).toEqual({ _tag: "Pending" });
    yield* settle;
    expect(pushes(context)).toBe(1);
    expect(yield* context.records.listPending).toEqual([]);
    expect(yield* SubscriptionRef.get(engine.status)).toEqual(clean);
  }));

  test("sends now and then while somebody types without a pause", Effect.fnUntraced(function* (context) {
    const engine = yield* startEngine(context);
    yield* engine.syncNow;
    context.log.length = 0;
    yield* type(context, 5 * 95);
    expect(pushes(context)).toBe(3);
    // The server hints at each push, also to the device that sent it. That may cost one more
    // look at the server, but must not keep the rounds going.
    expect(context.log.filter((entry) => entry === "pull").length).toBeLessThanOrEqual(6);
  }));

  test("does not go on letter by letter after a request", Effect.fnUntraced(function* (context) {
    // Each letter falls into a round, because the server takes its time.
    const remote: Remote = {
      ...context.remote,
      pull: (...args) => Effect.delay(context.remote.pull(...args), "300 millis"),
    };
    const engine = yield* startEngine({ ...context, remote });
    yield* Effect.forkScoped(engine.syncNow);
    yield* type(context, 50);
    expect(pushes(context)).toBeLessThanOrEqual(3);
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
    expect(yield* SubscriptionRef.get(engine.status)).toEqual(clean);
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
  test("a tab that cannot get the lock never syncs without it, and keeps trying", Effect.fnUntraced(function* (context) {
    let isBroken = true;
    const held = Effect.suspend(() => (isBroken ? Effect.die(new Error("bug")) : Effect.void));
    const lock = Layer.succeed(SyncLock, SyncLock.of({ held }));
    yield* context.write(r1);
    const engine = yield* startEngine({ ...context, lock });
    yield* TestClock.adjust("3 minutes");
    expect(context.log).toEqual([]);
    expect(yield* SubscriptionRef.get(engine.status)).toEqual({ _tag: "Standby" });
    isBroken = false;
    yield* TestClock.adjust("2 minutes");
    expect(yield* SubscriptionRef.get(engine.status)).toEqual(clean);
    expect(yield* context.stored).toHaveLength(1);
  }));

  /** One lock for all tabs. */
  const makeSharedLock = Effect.gen(function* () {
    const free = yield* Queue.unbounded<void>();
    yield* Queue.offer(free, undefined);
    const held = Effect.acquireRelease(
      Queue.take(free),
      () => Queue.offer(free, undefined),
      { interruptible: true },
    );
    return Layer.succeed(SyncLock, SyncLock.of({ held }));
  });

  test("only one talks to the server, and another takes over when it closes", Effect.fnUntraced(function* (context) {
    const lock = yield* makeSharedLock;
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
    expect(yield* SubscriptionRef.get(second.status)).toEqual(clean);
    expect(yield* context.stored).toHaveLength(2);
  }));
});
