import { JournalId, RecordStore } from "@ichinichi/contracts";
import { parseDay, type Day, type Note } from "@ichinichi/core";
import { Journal, layer as journalLayer, type NoteChange } from "@ichinichi/journal";
import { FakeCrypto, makeMemoryServer, MemoryRecordStore, syncOnce } from "@ichinichi/testing";
import { Effect, Layer, ManagedRuntime } from "effect";
import { features } from "../../src/app/features";
import { start } from "../../src/app/start";
import { layer as storeLayer, trouble } from "./store";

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
    };
  }
}

const banner = document.createElement("div");
banner.textContent = "Development version: notes are NOT encrypted";
banner.dataset.testid = "not-encrypted";
banner.style.cssText =
  "position:fixed;bottom:0;left:0;padding:2px 8px;background:#b91c1c;color:#fff;font-size:11px;z-index:9999;pointer-events:none";
document.body.append(banner);

const storage = Layer.mergeAll(storeLayer("ichinichi-harness"), FakeCrypto.layer());
const element = document.getElementById("root") as HTMLElement;
const runtime = await start(element, storage, features);

const other = ManagedRuntime.make(
  journalLayer.pipe(Layer.provideMerge(Layer.mergeAll(MemoryRecordStore.layer, FakeCrypto.layer()))),
);
const server = await other.runPromise(makeMemoryServer);
const sync = Effect.gen(function* () {
  const [store, journal] = [yield* RecordStore, yield* Journal];
  yield* syncOnce(store, server.remote, JournalId.make("harness"));
  yield* journal.absorb;
});
const dayOf = (text: string) => parseDay(text) as Day;

window.harness = {
  setDeaf: (isDeaf) => void (trouble.isDeaf = isDeaf),
  setFull: (isFull) => void (trouble.isFull = isFull),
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
