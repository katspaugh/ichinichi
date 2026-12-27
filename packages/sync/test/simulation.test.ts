import { Context, Deferred, Effect, Exit, Layer, Random, Scope, Stream, SubscriptionRef } from "effect";
import { TestClock } from "effect/testing";
import {
  BlobId,
  Offline,
  RecordStore,
  Rejected,
  RemoteJournal,
  type Envelope,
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
 * lost, repeated or refused, and the app is killed between any two steps, also while it
 * starts. Afterwards every device must show the same text, with every block that
 * ever reached a disk once.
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
  /** How often each upload failed. Any device may later send a note that shows the image. */
  readonly failedUploads: Map<BlobId, number>;
  /** Blocks written to some disk, even if the app was killed before it could say so. */
  readonly saved: Set<string>;
  readonly count: Record<Trouble, number>;
}
type Trouble = "kills" | "refusals" | "lostRequests" | "lostReplies" | "repeatedRequests" | "repeatedReplies";

/** The fake crypto is readable. */
const textOf = ({ ciphertext }: Envelope) => new TextDecoder().decode(ciphertext);
const blocksIn = (sealed: Envelope) => textOf(sealed).match(/<p>.*?<\/p>/g) ?? [];

/** Images a note shows, by the text `image:<id>` in its blocks. */
const imagesIn = ({ envelope }: ServerRecord) =>
  [...textOf(envelope).matchAll(/image:([\w-]+)/g)].map(([, id]) => BlobId.make(id));

const makeDevice = Effect.fnUntraced(function* (name: string, world: World) {
  // What is on disk outlives the app.
  const disk = Context.get(yield* Layer.build(MemoryRecordStore.layer), RecordStore);
  const blobDisk = yield* makeBlobStore;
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
          world.count.repeatedRequests++;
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

  /** The app may see one reply twice, with a kill in between. */
  const maybeTwice = <A, E>(work: Effect.Effect<A, E>) =>
    Effect.gen(function* () {
      yield* step(work);
      if (!world.trouble.on || !(yield* chance(0.1))) return;
      world.count.repeatedReplies++;
      yield* step(work);
    });

  const records: RecordStore["Service"] = {
    get: (...args) => step(disk.get(...args)),
    list: step(disk.list),
    damaged: step(disk.damaged),
    listPending: step(disk.listPending),
    writeLocal: (...args) =>
      step(
        Effect.tap(disk.writeLocal(...args), () =>
          Effect.sync(() => blocksIn(args[1]).forEach((block) => world.saved.add(block))),
        ),
      ),
    absorbIncoming: (...args) => step(disk.absorbIncoming(...args)),
    receive: (...args) => maybeTwice(disk.receive(...args)),
    startPush: (...args) => step(disk.startPush(...args)),
    abandonPush: (...args) => step(disk.abandonPush(...args)),
    settlePush: (...args) => maybeTwice(disk.settlePush(...args)),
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
        Effect.gen(function* () {
          // Also for a version that arrived earlier, if only its reply was lost.
          if (world.trouble.on && (yield* chance(0.1))) {
            world.count.refusals++;
            return yield* new Rejected({ message: "refused" });
          }
          const reply = yield* real.push(id, recordId, baseSeq, sealed);
          if (reply._tag === "Accepted") yield* checkImages(reply.record);
          return reply;
        }),
      ),
    putBlob: (...args) =>
      Effect.tapError(request(real.putBlob(...args)), () =>
        Effect.sync(() => void world.failedUploads.set(args[1], (world.failedUploads.get(args[1]) ?? 0) + 1)),
      ),
    getBlob: (...args) => request(real.getBlob(...args)),
    changes: (id) =>
      real.changes(id).pipe(Stream.filterEffect(() => Effect.map(chance(0.5), (heard) => heard && isOnline))),
  };
  const checkImages = Effect.fnUntraced(function* (record: ServerRecord) {
    for (const image of imagesIn(record)) {
      const stored = yield* Effect.orDie(real.getBlob(journalId, image));
      // After three failed rounds the engine stops holding notes back for an image.
      if (!stored && (world.failedUploads.get(image) ?? 0) < 3) world.lateImages.push(image);
    }
  });

  const boot = Effect.gen(function* () {
    const { scope } = app;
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
    app = { ...app, journal };
    engine = yield* startEngine({ records, blobs, remote }).pipe(Scope.provide(scope));
    return true;
  });
  const start = Effect.gen(function* () {
    for (;;) {
      const scope = yield* Scope.make();
      const killed = yield* Deferred.make<void>();
      app = { scope, killed, journal: undefined as never };
      if (yield* Effect.raceFirst(boot, Effect.as(Deferred.await(killed), false))) return;
      yield* Scope.close(scope, Exit.void);
    }
  });
  yield* start;

  const restartIfKilled = Effect.gen(function* () {
    if (!(yield* Deferred.isDone(app.killed))) return;
    yield* Scope.close(app.scope, Exit.void);
    yield* start;
  });

  let typed = 0;
  /** Appends or inserts a block. */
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
    });
    yield* Effect.raceFirst(save, Deferred.await(app.killed));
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
    failedUploads: new Map(),
    saved: new Set(),
    count: { kills: 0, refusals: 0, lostRequests: 0, lostReplies: 0, repeatedRequests: 0, repeatedReplies: 0 },
  };
  const devices = yield* Effect.forEach(
    Array.from({ length: DEVICES }, (_, index) => `d${index}`),
    (name) => makeDevice(name, world),
  );

  for (let index = 0; index < STEPS; index++) {
    const device = yield* Random.choice(devices);
    const day = yield* Random.choice(days);
    if (yield* chance(0.2)) device.setOnline(yield* Random.nextBoolean);
    yield* device.type(day).pipe(Effect.forkScoped({ startImmediately: true }));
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
  expect(blocks).toEqual(expect.arrayContaining([...world.saved]));
  expect(new Set(blocks).size, "no block appears twice").toBe(blocks.length);
  return { ...world.count, saved: world.saved.size };
});

describe("simulated devices", () => {
  const totals = {
    kills: 0,
    refusals: 0,
    lostRequests: 0,
    lostReplies: 0,
    repeatedRequests: 0,
    repeatedReplies: 0,
    saved: 0,
  };

  // A run takes 0.2 seconds, but far longer while the computer is busy.
  it.each(seeds)("agree and keep every block (SYNC_SEED=%i)", { timeout: 30_000 }, async (seed) => {
    const count = await runTest(
      Effect.scoped(simulate).pipe(Random.withSeed(seed), Effect.provide(TestClock.layer())),
      { seconds: 25 },
    );
    for (const key of Object.keys(totals) as (keyof typeof totals)[]) totals[key] += count[key];
  });

  it.skipIf(seeds.length < 60)("met every kind of trouble", () => {
    for (const count of Object.values(totals)) expect(count).toBeGreaterThan(seeds.length);
  });
});
