import { Context, Effect, Layer, Stream, SubscriptionRef } from "effect";
import {
  BlobStore,
  JournalCrypto,
  JournalId,
  RecordStore,
  RemoteJournal,
  UnknownKey,
  type SyncPermit,
} from "@ichinichi/contracts";
import { parseDay, type Day } from "@ichinichi/core";
import { layer as syncLayer, SyncEngine, unsharedLock } from "@ichinichi/sync";
import { FakeCrypto, MemoryRecordStore, type MemoryServer } from "@ichinichi/testing";
import { Journal, layer, type JournalEvent } from "../src/index";

export const today = parseDay("26-12-2026") as Day;
const journalId = JournalId.make("journal");

/** Runs the sync engine until it has nothing left to do, then stops it. Gives its state. */
const syncOnce = (store: RecordStore["Service"], server: MemoryServer) =>
  SyncEngine.use((engine) =>
    Effect.andThen(engine.syncNow, SubscriptionRef.get(engine.status)),
  ).pipe(
    Effect.provide(
      // Only crypto may create a permit. This pretends the recovery key was confirmed.
      syncLayer({ journalId } as SyncPermit).pipe(
        Layer.provide([
          Layer.succeed(RecordStore, store),
          Layer.succeed(RemoteJournal, server.remote),
          Layer.mock(BlobStore, { listPending: Effect.succeed([]) }),
          unsharedLock,
        ]),
      ),
    ),
  );

/** A key that some devices get later than others. */
export interface LateKey {
  hasArrived: boolean;
  /** Which envelopes were sealed with it. */
  readonly nonces: Set<string>;
}

/** `sealsWith`: this device has the key. `waitsFor`: it cannot open anything sealed with it yet. */
const cryptoWith = ({ sealsWith, waitsFor }: { sealsWith?: LateKey; waitsFor?: LateKey }) =>
  Layer.effect(
    JournalCrypto,
    Effect.map(JournalCrypto, (crypto) =>
      JournalCrypto.of({
        ...crypto,
        seal: (id, text) =>
          Effect.tap(crypto.seal(id, text), ({ nonce }) =>
            Effect.sync(() => sealsWith?.nonces.add(String(nonce))),
          ),
        open: (id, envelope) =>
          waitsFor && !waitsFor.hasArrived && waitsFor.nonces.has(String(envelope.nonce))
            ? Effect.fail(new UnknownKey({ keyId: envelope.keyId }))
            : crypto.open(id, envelope),
      }),
    ),
  ).pipe(Layer.provide(FakeCrypto.layer()));

export const makeDevice = Effect.fnUntraced(function* (
  server: MemoryServer,
  keys: Parameters<typeof cryptoWith>[0] = {},
) {
  const services = yield* Layer.build(
    layer.pipe(Layer.provideMerge(Layer.mergeAll(MemoryRecordStore.layer, cryptoWith(keys)))),
  );
  const journal = Context.get(services, Journal);
  const store = Context.get(services, RecordStore);
  const crypto = Context.get(services, JournalCrypto);
  const events: JournalEvent[] = [];
  yield* journal.events.pipe(
    Stream.runForEach((event) => Effect.sync(() => void events.push(event))),
    Effect.forkScoped({ startImmediately: true }),
  );
  return {
    journal,
    store,
    crypto,
    events,
    blocks: Effect.map(journal.read(today), (note) => note?.blocks ?? null),
    type: (...text: string[]) =>
      Effect.flatMap(journal.read(today), (note) => journal.write(today, { blocks: text }, note)),
    record: Effect.flatMap(crypto.recordIdFor(`note:${today}`), (id) =>
      Effect.flatMap(store.get(id), (record) =>
        record ? Effect.succeed(record) : Effect.die("no record"),
      ),
    ),
    sync: Effect.tap(syncOnce(store, server), journal.absorb),
  };
});
export type Device = Effect.Success<ReturnType<typeof makeDevice>>;
