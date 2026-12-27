import { act, cleanup, configure } from "@testing-library/react";
import { JournalId } from "@ichinichi/contracts";
import { parseDay, type Day } from "@ichinichi/core";
import { createJournalKey, layer as cryptoLayer } from "@ichinichi/crypto";
import { Journal } from "@ichinichi/journal";
import { MemoryBlobStore, MemoryRecordStore } from "@ichinichi/testing";
import { Effect, Layer } from "effect";
import { afterEach, beforeEach, vi } from "vitest";
import { start } from "../../src/app/start";
import type { Feature } from "../../src/ui/feature";

// The whole app starts here, with real encryption. A busy computer needs time for that.
configure({ asyncUtilTimeout: 8_000 });
vi.setConfig({ testTimeout: 30_000 });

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
  );
  await act(async () => {
    runtime = await start(root, storage, features);
  });
  for (const [day, blocks] of Object.entries(notes)) await write(day, blocks);
}

/** Stores a note past the editor, as sync does. */
export const write = (day: string, blocks: ReadonlyArray<string>) =>
  act(async () => {
    const on = parseDay(day) as Day;
    await runtime?.runPromise(
      Effect.flatMap(Journal, (journal) =>
        Effect.flatMap(journal.read(on), (note) => journal.write(on, { blocks }, note)),
      ),
    );
  });

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  Element.prototype.scrollIntoView = () => undefined;
  localStorage.clear();
  localStorage.setItem("dailynote_intro_seen_v1", "1");
});
afterEach(async () => {
  cleanup();
  await runtime?.dispose();
  runtime = undefined;
  vi.unstubAllGlobals();
});
