import {
  BlobId,
  BlobStore,
  JournalCrypto,
  JournalId,
  RecordStore,
  StoreFull,
  type Envelope,
} from "@ichinichi/contracts";
import { parseDay, type Day, type Note } from "@ichinichi/core";
import { Journal, layer as journalLayer, type NoteChange } from "@ichinichi/journal";
import { makeMemoryServer, MemoryRecordStore, syncOnce } from "@ichinichi/testing";
import { Effect, Layer, ManagedRuntime, Stream, SubscriptionRef } from "effect";
import { features } from "../../src/app/features";
import { start } from "../../src/app/start";
import { storage as realStorage } from "../../src/features/account";
import { RemoteImages } from "../../src/platform/remoteImages";
import type { AddToNewEntry, Feature } from "../../src/ui/feature";

declare global {
  interface Window {
    /** For the browser tests. */
    harness: {
      /** What is stored for a day, or null. */
      read: (day: string) => Promise<Note | null>;
      /** Writes a note on this device, past the editor. */
      write: (day: string, change: NoteChange) => Promise<void>;
      /** Changes a note on a second device, then syncs both. */
      writeElsewhere: (day: string, edit: (blocks: string[]) => string[]) => Promise<void>;
      /** Hides changes from the app, as if the browser had frozen the tab. */
      setDeaf: (isDeaf: boolean) => void;
      /** Lets every attempt to store something fail. */
      setFull: (isFull: boolean) => void;
      /** How many attempts failed for that reason. */
      refused: () => number;
      /** Lets images wait before they are stored, until it is called with false. */
      holdImages: (isHeld: boolean) => void;
      /** Puts images on the server, by id, as base64. Turns sync of images on. */
      offerImages: (images: Record<string, string>) => Promise<void>;
      /** What a feature under the box for a new entry gets. */
      addToNewEntry: AddToNewEntry;
    };
  }
}

const trouble = { isDeaf: false, isFull: false, refused: 0 };
let imagesMayPass = Promise.resolve();
let letImagesPass = () => {};
const orFull = <A, E>(write: Effect.Effect<A, E>): Effect.Effect<A, E | StoreFull> =>
  Effect.suspend((): Effect.Effect<A, E | StoreFull> => {
    if (!trouble.isFull) return write;
    trouble.refused++;
    return Effect.fail(new StoreFull());
  });
/** The app's own storage, except for the trouble that a test asks for. */
const records = Layer.effect(
  RecordStore,
  Effect.map(RecordStore, (store) =>
    RecordStore.of({
      ...store,
      writeLocal: (...args) => orFull(store.writeLocal(...args)),
      absorbIncoming: (...args) => orFull(store.absorbIncoming(...args)),
      changes: Stream.filter(store.changes, () => !trouble.isDeaf),
    }),
  ),
);
const blobs = Layer.effect(
  BlobStore,
  Effect.map(BlobStore, (store) =>
    BlobStore.of({ ...store, put: (...args) =>
        Effect.andThen(Effect.promise(() => imagesMayPass), orFull(store.put(...args))),
    }),
  ),
);
const storage = Layer.mergeAll(records, blobs).pipe(Layer.provideMerge(realStorage));

let addToNewEntry: AddToNewEntry | null = null;
const probe: Feature = {
  name: "probe",
  DayExtra: (props) => {
    addToNewEntry = props.addToNewEntry;
    return null;
  },
};
const element = document.getElementById("root") as HTMLElement;
const runtime = await start(element, storage, [...features, probe]);

/** A second device with the same keys. */
const other = ManagedRuntime.make(
  journalLayer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        MemoryRecordStore.layer,
        Layer.effect(
          JournalCrypto,
          Effect.promise(() => runtime.runPromise(Effect.map(JournalCrypto, (crypto) => crypto))),
        ),
      ),
    ),
  ),
);
const server = await Effect.runPromise(makeMemoryServer);
const sync = Effect.gen(function* () {
  const [store, journal] = [yield* RecordStore, yield* Journal];
  yield* syncOnce(store, server.remote, JournalId.make("harness"));
  yield* journal.absorb;
});
const dayOf = (text: string) => parseDay(text) as Day;

window.harness = {
  addToNewEntry: (blocks) => addToNewEntry?.(blocks),
  setDeaf: (isDeaf) => void (trouble.isDeaf = isDeaf),
  setFull: (isFull) => void (trouble.isFull = isFull),
  refused: () => trouble.refused,
  holdImages: (isHeld) => {
    letImagesPass();
    if (isHeld) imagesMayPass = new Promise((resolve) => (letImagesPass = resolve));
  },
  offerImages: (images) =>
    runtime.runPromise(
      Effect.gen(function* () {
        const [crypto, remote] = [yield* JournalCrypto, yield* RemoteImages];
        const sealed = new Map<string, Envelope>();
        for (const [id, base64] of Object.entries(images)) {
          const bytes = Uint8Array.from(atob(base64), (one) => one.charCodeAt(0));
          sealed.set(id, yield* crypto.sealBlob(BlobId.make(id), bytes));
        }
        yield* SubscriptionRef.set(remote.fetch, (id) => Effect.succeed(sealed.get(id) ?? null));
      }),
    ),
  read: (day) => runtime.runPromise(Effect.flatMap(Journal, (journal) => journal.read(dayOf(day)))),
  write: (day, change) =>
    runtime.runPromise(
      Effect.flatMap(Journal, (journal) =>
        journal
          .read(dayOf(day))
          .pipe(Effect.flatMap((note) => journal.write(dayOf(day), change, note))),
      ).pipe(Effect.asVoid),
    ),
  writeElsewhere: async (day, edit) => {
    await runtime.runPromise(sync);
    await other.runPromise(
      Effect.gen(function* () {
        yield* sync;
        const journal = yield* Journal;
        const note = yield* journal.read(dayOf(day));
        yield* journal.write(dayOf(day), { blocks: edit([...(note?.blocks ?? [])]) }, note);
        yield* sync;
      }),
    );
    await runtime.runPromise(sync);
  },
};
