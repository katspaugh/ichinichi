import "fake-indexeddb/auto";
import { act, cleanup, configure } from "@testing-library/react";
import { JournalId } from "@ichinichi/contracts";
import { parseDay, type Day, type Weather } from "@ichinichi/core";
import { createJournalKey, layer as cryptoLayer } from "@ichinichi/crypto";
import { Journal } from "@ichinichi/journal";
import { MemoryBlobStore, MemoryRecordStore } from "@ichinichi/testing";
import { Effect, Layer } from "effect";
import { afterEach, beforeEach, vi } from "vitest";
import { start } from "../../src/app/start";
import { storage as realStorage } from "../../src/features/account";
import type { Feature } from "../../src/ui/feature";

// The default of a second is too short for a whole app on a busy computer.
configure({ asyncUtilTimeout: 10_000 });

let runtime: Awaited<ReturnType<typeof start>> | undefined;

/** Starts the whole app in memory, at an address, with invented notes. */
export async function run(
  address: string,
  features: ReadonlyArray<Feature>,
  notes: Readonly<Record<string, ReadonlyArray<string>>> = {},
) {
  window.history.replaceState(null, "", address);
  const root = document.createElement("div");
  document.body.replaceChildren(root);
  const storage = Layer.mergeAll(
    MemoryRecordStore.layer,
    MemoryBlobStore.layer,
    cryptoLayer(JournalId.make("test"), await Effect.runPromise(createJournalKey)),
  ).pipe(Layer.provideMerge(realStorage));
  await act(async () => {
    runtime = await start(root, storage, features);
  });
  for (const [day, blocks] of Object.entries(notes)) await write(day, blocks);
}

/** Closes the app. What it has put into `localStorage` and IndexedDB stays. */
export async function close() {
  cleanup();
  await runtime?.dispose();
  runtime = undefined;
}

/** Stores a note past the editor, as sync does. */
export const write = (day: string, blocks: ReadonlyArray<string>, weather?: Weather) =>
  act(async () => {
    const on = parseDay(day) as Day;
    await runtime?.runPromise(
      Effect.flatMap(Journal, (journal) =>
        Effect.flatMap(journal.read(on), (note) => journal.write(on, { blocks, weather }, note)),
      ),
    );
  });

/** What is stored for a day, or null. */
export const note = (day: string) =>
  runtime?.runPromise(Effect.flatMap(Journal, (journal) => journal.read(parseDay(day) as Day)));

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  Element.prototype.scrollIntoView = () => undefined;
  localStorage.clear();
  localStorage.setItem("dailynote_intro_seen_v1", "1");
});
afterEach(async () => {
  await close();
  vi.unstubAllGlobals();
});
