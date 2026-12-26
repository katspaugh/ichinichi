import { Context, Deferred, Effect, Exit, Layer, Random, Scope, Stream, SubscriptionRef } from "effect";
import { TestClock } from "effect/testing";
import {
  BlobId,
  Offline,
  RecordStore,
  RemoteJournal,
  type RecordId,
  type ServerRecord,
} from "@ichinichi/contracts";
import { parseDay, type Day } from "@ichinichi/core";
import { Journal, layer as journalLayer } from "@ichinichi/journal";
import {
  FakeCrypto,
  envelope,
  makeMemoryServer,
  MemoryRecordStore,
  runTest,
  type MemoryServer,
} from "@ichinichi/testing";
import { describe, expect, it } from "vitest";
import type { SyncEngine } from "../src/index";
import { journalId, makeBlobStore, startEngine } from "./support";

/**
 * Devices type while their connection comes and goes, requests and replies get
 * lost or repeated, and the app is killed between any two steps. Afterwards every
 * device must show the same text, with every block once.
 *
 * Replay one run:  SYNC_SEED=123 yarn vitest run packages/sync
 * Search for more: SYNC_RUNS=2000 yarn vitest run packages/sync
 */
const seeds = process.env.SYNC_SEED
  ? [Number(process.env.SYNC_SEED)]
  : Array.from({ length: Number(process.env.SYNC_RUNS ?? 60) }, (_, index) => index + 1);

const days = ["24-12-2026", "25-12-2026", "26-12-2026"].map((day) => parseDay(day) as Day);
const DEVICES = 3;
const STEPS = 40;
/** Before and again after every step of the app. */
const KILL = 0.03;

const chance = (probability: number) => Effect.map(Random.next, (value) => value < probability);

/** Faults stop at the end, so that the devices get a chance to agree. */
interface World {
  readonly server: MemoryServer;
  readonly trouble: { on: boolean };
  /** Images that reached the server after a note that shows them, without need. */
  readonly lateImages: BlobId[];
  readonly count: Record<"kills" | "lostRequests" | "lostReplies" | "repeats", number>;
}

/** Images a note shows, by the text `image:<id>` in its blocks. The fake crypto is readable. */
const imagesIn = ({ envelope: { ciphertext } }: ServerRecord) =>
  [...new TextDecoder().decode(ciphertext).matchAll(/image:([\w-]+)/g)].map(([, id]) => BlobId.make(id));

const makeDevice = Effect.fnUntraced(function* (name: string, world: World) {
  // What is on disk outlives the app.
  const disk = Context.get(yield* Layer.build(MemoryRecordStore.layer), RecordStore);
  const blobDisk = yield* makeBlobStore;
  const failedUploads = new Map<BlobId, number>();
  let isOnline = true;
  let engine: SyncEngine["Service"];
  let app: { scope: Scope.Closeable; journal: Journal["Service"]; killed: Deferred.Deferred<void> };

  /** One step of the app, before or after which it may be killed. */
  const step = <A, E>(work: Effect.Effect<A, E>): Effect.Effect<A, E> =>
    Effect.gen(function* () {
      const { killed } = app;
      const kill = Effect.suspend(() => {
        world.count.kills++;
        return Effect.andThen(Deferred.succeed(killed, undefined), Effect.never);
      });
      if (world.trouble.on && (yield* chance(KILL))) return yield* kill;
      const result = yield* work;
      if (world.trouble.on && (yield* chance(KILL))) return yield* kill;
      return result;
    });

  const request = <A, E>(work: Effect.Effect<A, E>): Effect.Effect<A, E | Offline> =>
    step(
      Effect.gen(function* () {
        yield* Effect.sleep(yield* Random.nextBetween(1, 2000));
        if (!isOnline) return yield* new Offline();
        if (!world.trouble.on) return yield* work;
        if (yield* chance(0.1)) {
          world.count.lostRequests++;
          return yield* new Offline();
        }
        let reply = yield* work;
        if (yield* chance(0.1)) {
          world.count.repeats++;
          reply = yield* work;
        }
        yield* Effect.sleep(yield* Random.nextBetween(1, 2000));
        if (yield* chance(0.15)) {
          world.count.lostReplies++;
          return yield* new Offline();
        }
        return reply;
      }),
    );

  const records: RecordStore["Service"] = {
    get: (...args) => step(disk.get(...args)),
    list: step(disk.list),
    damaged: step(disk.damaged),
    listPending: step(disk.listPending),
    writeLocal: (...args) => step(disk.writeLocal(...args)),
    absorbIncoming: (...args) => step(disk.absorbIncoming(...args)),
    receive: (...args) => step(disk.receive(...args)),
    startPush: (...args) => step(disk.startPush(...args)),
    settlePush: (...args) => step(disk.settlePush(...args)),
    cursor: step(disk.cursor),
    changes: disk.changes,
  };
  const blobs = {
    put: (...args: Parameters<typeof blobDisk.put>) => step(blobDisk.put(...args)),
    get: (...args: Parameters<typeof blobDisk.get>) => step(blobDisk.get(...args)),
    listPending: step(blobDisk.listPending),
    markUploaded: (...args: Parameters<typeof blobDisk.markUploaded>) =>
      step(blobDisk.markUploaded(...args)),
  };
  const { remote: real } = world.server;
  const remote: RemoteJournal["Service"] = {
    // Small pages, so that kills also fall between them.
    pull: (id, after) => request(real.pull(id, after, 2)),
    push: (id, recordId, baseSeq, sealed) =>
      request(
        Effect.tap(real.push(id, recordId, baseSeq, sealed), (reply) =>
          reply._tag === "Accepted" ? checkImages(reply.record) : Effect.void,
        ),
      ),
    putBlob: (...args) =>
      Effect.tapError(request(real.putBlob(...args)), () =>
        Effect.sync(() => void failedUploads.set(args[1], (failedUploads.get(args[1]) ?? 0) + 1)),
      ),
    getBlob: (...args) => request(real.getBlob(...args)),
    changes: (id) =>
      real.changes(id).pipe(Stream.filterEffect(() => Effect.map(chance(0.5), (heard) => heard && isOnline))),
  };
  const checkImages = Effect.fnUntraced(function* (record: ServerRecord) {
    for (const image of imagesIn(record)) {
      const stored = yield* Effect.orDie(real.getBlob(journalId, image));
      // After three failed rounds the engine stops holding notes back for an image.
      if (!stored && (failedUploads.get(image) ?? 0) < 3) world.lateImages.push(image);
    }
  });

  const start = Effect.gen(function* () {
    const scope = yield* Scope.make();
    const killed = yield* Deferred.make<void>();
    // Nothing is killed while starting. A crash then equals one just before.
    app = { scope, killed, journal: undefined as never };
    const wasOn = world.trouble.on;
    world.trouble.on = false;
    const journal = Context.get(
      yield* Layer.build(
        journalLayer.pipe(
          Layer.provide(Layer.mergeAll(Layer.succeed(RecordStore, records), FakeCrypto.layer())),
        ),
      ).pipe(Scope.provide(scope)),
      Journal,
    );
    // As the app does at start-up, for whatever arrived before the last crash.
    yield* journal.absorb;
    app = { scope, killed, journal };
    world.trouble.on = wasOn;
    engine = yield* startEngine({ records, blobs, remote }).pipe(Scope.provide(scope));
  });
  yield* start;

  const restartIfKilled = Effect.gen(function* () {
    if (!(yield* Deferred.isDone(app.killed))) return;
    yield* Scope.close(app.scope, Exit.void);
    yield* start;
  });

  let typed = 0;
  /** Appends or inserts a block. True once the app has said it is saved. */
  const type = Effect.fnUntraced(function* (day: Day) {
    const withImage = yield* chance(0.3);
    const blobId = BlobId.make(`${name}-image-${typed}`);
    const block = `<p>${name}-${typed++}${withImage ? ` image:${blobId}` : ""}</p>`;
    const { journal } = app;
    const save = Effect.gen(function* () {
      if (withImage) yield* blobs.put(blobId, envelope(), false);
      const note = yield* journal.read(day);
      const before = note?.blocks ?? [];
      const at = yield* Random.nextIntBetween(0, before.length + 1);
      yield* Effect.sleep(yield* Random.nextBetween(1, 5000));
      yield* journal.write(day, { blocks: [...before.slice(0, at), block, ...before.slice(at)] }, note);
      return block;
    });
    return yield* Effect.raceFirst(save, Effect.as(Deferred.await(app.killed), null));
  });

  return {
    type,
    restartIfKilled,
    setOnline: (value: boolean) => void (isOnline = value),
    read: Effect.suspend(() => Effect.forEach(days, (day) => app.journal.read(day))).pipe(
      Effect.map((notes) => notes.map((note) => note?.blocks ?? [])),
    ),
    pending: Effect.all([disk.listPending, blobDisk.listPending]).pipe(
      Effect.map(([notes, images]): ReadonlyArray<RecordId | BlobId> => [...notes, ...images]),
    ),
    status: Effect.suspend(() => SubscriptionRef.get(engine.status)),
    stop: Effect.suspend(() => Scope.close(app.scope, Exit.void)),
  };
});

const simulate = Effect.gen(function* () {
  const world: World = {
    server: yield* makeMemoryServer,
    trouble: { on: true },
    lateImages: [],
    count: { kills: 0, lostRequests: 0, lostReplies: 0, repeats: 0 },
  };
  const devices = yield* Effect.forEach(
    Array.from({ length: DEVICES }, (_, index) => `d${index}`),
    (name) => makeDevice(name, world),
  );
  const saved: string[] = [];

  for (let index = 0; index < STEPS; index++) {
    const device = yield* Random.choice(devices);
    const day = yield* Random.choice(days);
    if (yield* chance(0.2)) device.setOnline(yield* Random.nextBoolean);
    yield* device.type(day).pipe(
      Effect.tap((block) => Effect.sync(() => void (block && saved.push(block)))),
      Effect.forkScoped({ startImmediately: true }),
    );
    yield* TestClock.adjust(yield* Random.nextBetween(1, 20_000));
    yield* Effect.forEach(devices, (each) => each.restartIfKilled);
  }

  world.trouble.on = false;
  devices.forEach((device) => device.setOnline(true));
  for (let minute = 0; minute < 40; minute++) {
    yield* TestClock.adjust("1 minute");
    yield* Effect.forEach(devices, (each) => each.restartIfKilled);
  }

  const texts = yield* Effect.forEach(devices, (device) => device.read);
  const pending = yield* Effect.forEach(devices, (device) => device.pending);
  // A routine look at the server may be under way. It must end soon.
  const states = yield* Effect.forEach(devices, (device) =>
    device.status.pipe(
      Effect.tap(({ _tag }) => (_tag === "Syncing" ? TestClock.adjust("1 second") : Effect.void)),
      Effect.repeat({ until: ({ _tag }) => _tag !== "Syncing", times: 30 }),
    ),
  );
  yield* Effect.forEach(devices, (device) => device.stop);

  for (const text of texts) expect(text).toEqual(texts[0]);
  expect(pending.flat()).toEqual([]);
  for (const state of states) expect(state).toEqual({ _tag: "Idle", problems: [], unsynced: 0 });
  expect(world.lateImages).toEqual([]);
  const blocks = texts[0].flat();
  expect(blocks).toEqual(expect.arrayContaining(saved));
  expect(new Set(blocks).size, "no block appears twice").toBe(blocks.length);
  return { ...world.count, saved: saved.length };
});

describe("simulated devices", () => {
  const totals = { kills: 0, lostRequests: 0, lostReplies: 0, repeats: 0, saved: 0 };

  it.each(seeds)("agree and keep every block (SYNC_SEED=%i)", async (seed) => {
    const count = await runTest(
      Effect.scoped(simulate).pipe(Random.withSeed(seed), Effect.provide(TestClock.layer())),
    );
    for (const key of Object.keys(totals) as (keyof typeof totals)[]) totals[key] += count[key];
  });

  it.skipIf(seeds.length < 60)("met every kind of trouble", () => {
    for (const count of Object.values(totals)) expect(count).toBeGreaterThan(seeds.length);
  });
});
