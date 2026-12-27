import { BlobStore, RecordStore, type JournalId, type StoreError } from "@ichinichi/contracts";
import { parseDay, type Day } from "@ichinichi/core";
import { KeyStore, type DeviceKeys } from "@ichinichi/store";
import { MemoryBlobStore, MemoryRecordStore } from "@ichinichi/testing";
import { Context, Effect, Layer, Scope, SubscriptionRef } from "effect";
import {
  buildApart,
  DeviceJournals,
  openActive,
  notesOf,
  type OpenJournal,
  type Stores,
} from "../../../src/features/account/journals";
import { DeviceRegistry, emptyRegistry, inMemory } from "../../../src/features/account/registry";

const memoryKeyStore = Layer.sync(KeyStore, () => {
  let stored: DeviceKeys | null = null;
  return KeyStore.of({
    load: Effect.sync(() => stored),
    saveFirst: (keys) => Effect.sync(() => (stored ??= keys)),
    saveReceipt: (receipt) =>
      Effect.sync(() => {
        if (!stored) throw new Error("A receipt needs a journal");
        stored = { ...stored, receipt };
      }),
  });
});

/** Ends the app right after a number of writes, as if the browser had been killed. */
export class Stopped {
  readonly _tag = "Stopped";
}

/**
 * A browser profile. What it stores outlives every run of the app. `stopAfter` counts
 * the writes to any of its databases, across all journals.
 */
export const makeDevice = Effect.gen(function* () {
  const disk = yield* Effect.scope;
  const databases = new Map<JournalId, Context.Context<Stores>>();
  const registryRef = yield* SubscriptionRef.make(emptyRegistry);
  let writesLeft = Infinity;
  let writes = 0;

  const guarded = <A, E, R>(write: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.suspend(() => {
      if (writesLeft <= 0) return Effect.die(new Stopped());
      return Effect.tap(write, () => {
        writes++;
        return --writesLeft === 0 ? Effect.die(new Stopped()) : Effect.void;
      });
    });

  /** Lets the named methods count as writes. */
  const guard = <S extends object>(service: S, names: ReadonlyArray<keyof S>): S => {
    const copy = { ...service };
    for (const name of names) {
      const method = service[name] as (...args: unknown[]) => Effect.Effect<unknown>;
      copy[name] = ((...args: unknown[]) => guarded(method(...args))) as S[keyof S];
    }
    return copy;
  };

  const stores = (id: JournalId): Layer.Layer<Stores, StoreError> =>
    Layer.effectContext(
      Effect.gen(function* () {
        let database = databases.get(id);
        if (!database) {
          const layers = Layer.mergeAll(MemoryRecordStore.layer, MemoryBlobStore.layer, memoryKeyStore);
          database = yield* buildApart(layers).pipe(Scope.provide(disk));
          databases.set(id, database);
        }
        const [records, blobs, keys] = [RecordStore, BlobStore, KeyStore] as const;
        return Context.make(
          RecordStore,
          guard(Context.get(database, records), ["writeLocal", "absorbIncoming", "receive", "startPush", "settlePush"]),
        ).pipe(
          Context.add(BlobStore, guard(Context.get(database, blobs), ["put", "markUploaded"])),
          Context.add(KeyStore, guard(Context.get(database, keys), ["saveFirst", "saveReceipt"])),
        );
      }),
    );

  const services = Layer.mergeAll(
    Layer.succeed(DeviceRegistry, guard(inMemory(registryRef), ["change"])),
    Layer.succeed(DeviceJournals, DeviceJournals.make(stores)),
  );

  return {
    services,
    databases,
    registry: registryRef,
    /** How many writes there have been since the device was made. */
    writes: () => writes,
    stopAfter: (count: number) => void (writesLeft = count),
    hasStopped: () => writesLeft <= 0,
    /** Runs something as one life of the app: it ends when the effect does. */
    run: <A, E>(
      effect: Effect.Effect<A, E, DeviceRegistry | DeviceJournals | Scope.Scope>,
    ): Effect.Effect<A, E> => Effect.scoped(Effect.provide(effect, services)),
  };
});
export type Device = Effect.Success<typeof makeDevice>;

export const day = (text: string): Day => {
  const parsed = parseDay(text);
  if (!parsed) throw new Error(`Not a day: ${text}`);
  return parsed;
};
export const p = (text: string) => `<div>${text}</div>`;

export const write = Effect.fnUntraced(function* (journal: OpenJournal, on: string, text: string) {
  const notes = yield* notesOf(journal);
  yield* notes.write(day(on), { blocks: [p(text)] }, yield* notes.read(day(on)));
});

/** Every note of a journal as text, by day. */
export const textsOf = Effect.fnUntraced(function* (journal: OpenJournal) {
  const notes = yield* (yield* notesOf(journal)).notes;
  return Object.fromEntries(notes.map((note) => [note.day, note.blocks.join("")]));
});

export const openJournal = Effect.fnUntraced(function* (id: JournalId) {
  const journal = yield* (yield* DeviceJournals).open(id);
  if (!journal) throw new Error("This device has no such journal");
  return journal;
});
export { openActive };
