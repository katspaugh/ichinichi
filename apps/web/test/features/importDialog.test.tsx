// @vitest-environment jsdom
import { RecordStore } from "@ichinichi/contracts";
import { parseDay, type Day } from "@ichinichi/core";
import { Journal } from "@ichinichi/journal";
import { FakeCrypto, MemoryBlobStore, MemoryRecordStore } from "@ichinichi/testing";
import { act, cleanup, configure, fireEvent, screen, waitFor } from "@testing-library/react";
import { Effect, Layer } from "effect";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { start } from "../../src/app/start";
import { storage } from "../../src/features/account";
import { importNotes } from "../../src/features/import";

// The code that reads old notes loads with the dialog, which takes time on a busy machine.
configure({ asyncUtilTimeout: 15_000 });
vi.setConfig({ testTimeout: 30_000 });

const server = { url: "https://old.example.com", publicKey: "public" };
let runtime: Awaited<ReturnType<typeof start>> | undefined;

/** What the old app stores for a journal without an account. */
async function installOldNotes(rows: ReadonlyArray<object>, id = "local") {
  const request = indexedDB.open(`rxdb-dexie-ichinichi-${id}--1--notes`, 10);
  request.onupgradeneeded = () => {
    const docs = request.result.createObjectStore("docs", { keyPath: "date" });
    for (const row of rows) docs.put(row);
  };
  await new Promise((resolve, reject) => {
    request.onsuccess = resolve;
    request.onerror = reject;
  });
  request.result.close();
}
const note = (date: string, content: unknown) => ({
  date,
  content,
  updatedAt: "2026-03-01T10:00:00.000Z",
  isDeleted: false,
});

const run = async (
  features = [importNotes(server)],
  store: Layer.Layer<RecordStore> = MemoryRecordStore.layer,
) => {
  const root = document.createElement("div");
  document.body.replaceChildren(root);
  await act(async () => {
    runtime = await start(
      root,
      Layer.mergeAll(store, MemoryBlobStore.layer, FakeCrypto.layer()).pipe(
        Layer.provideMerge(storage),
      ),
      features,
    );
  });
  fireEvent.click(screen.getByRole("button", { name: "Open settings" }));
  fireEvent.click(await screen.findByRole("button", { name: "Copy notes from the old app" }));
  await screen.findByRole("button", { name: "Not now" });
};
const copy = () => screen.getByRole<HTMLButtonElement>("button", { name: "Copy notes" });
const oldNotesStay = /The old notes are still in the old app/;

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.stubGlobal("indexedDB", new IDBFactory());
  window.history.replaceState(null, "", "/?date=01-01-2020");
  localStorage.setItem("dailynote_intro_seen_v1", "1");
});
afterEach(async () => {
  cleanup();
  await runtime?.dispose();
  runtime = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("copies what is on this device, says what is wrong, and adds nothing the second time", async () => {
  await installOldNotes([note("01-03-2026", "<p>old text</p>"), note("02-03-2026", 5)]);
  await run();
  expect(screen.getByText(/^Found on this device: 1 day with notes\.$/)).toBeTruthy();
  expect(screen.getByText(/1 note cannot be read/)).toBeTruthy();
  fireEvent.click(copy());

  await screen.findByText("1 day and 0 images copied and checked.");
  expect(
    screen.getByText(/Monday, March 2, 2026: not brought over, because it is damaged/),
  ).toBeTruthy();
  expect(screen.getByText(oldNotesStay)).toBeTruthy();
  const stored = await runtime?.runPromise(
    Journal.use((journal) => journal.read(parseDay("01-03-2026") as Day)),
  );
  expect(stored?.blocks).toEqual(["<p>old text</p>"]);

  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: "Copy your old notes" })).toBeNull(),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Copy notes from the old app", hidden: true }),
  );
  fireEvent.click(await screen.findByRole("button", { name: "Copy notes" }));
  await screen.findByText("Nothing new was copied. 1 day was here already.");
  expect(screen.getByText(oldNotesStay)).toBeTruthy();
});

it("shows text that was left out", async () => {
  await installOldNotes([{ ...note("01-01-2020", "<p>old words</p>"), isDeleted: true }]);
  await run();
  await runtime?.runPromise(
    Journal.use((journal) =>
      journal.write(parseDay("01-01-2020") as Day, { blocks: ["<p>new</p>"] }, null),
    ),
  );
  fireEvent.click(copy());
  await screen.findByText(/January 1, 2020: a deleted note on this device was left out/);
  expect(screen.getByText("old words")).toBeTruthy();
});

it("says plainly that nothing was found, and where to look, instead of reporting success", async () => {
  await run([importNotes(null)]);
  expect(screen.getByText(/^There are no notes of the old app here\./)).toBeTruthy();
  expect(screen.getByText(new RegExp(`This is ${location.host}\\.`))).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Copy notes" })).toBeNull();
});

it("says that the browser hides the old notes, which is not the same as having none", async () => {
  vi.stubGlobal("indexedDB", { databases: () => Promise.reject(new Error("refused")) });
  await run([importNotes(null)]);
  expect(screen.getByText(/does not show what the old app stored/)).toBeTruthy();
  expect(screen.queryByText(/There are no notes/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Copy notes" })).toBeNull();
});

it("reports no success if nothing arrived", async () => {
  await installOldNotes([note("02-03-2026", 5)]);
  await run([importNotes(null)]);
  fireEvent.click(copy());
  await screen.findByText("Nothing was copied.");
  expect(screen.getByText(/March 2, 2026: not brought over/)).toBeTruthy();
});

it("says that the password is wrong, and keeps what was typed", async () => {
  const fetch = vi.fn(async () =>
    Response.json({ code: 400, error_code: "invalid_credentials", msg: "no" }, { status: 400 }),
  );
  vi.stubGlobal("fetch", fetch);
  await run();
  const email = screen.getByLabelText<HTMLInputElement>("Email");
  fireEvent.change(email, { target: { value: "a@example.com" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "wrong" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  await screen.findByText("The email or the password is wrong.");
  await waitFor(() => expect(email.value).toBe("a@example.com"));
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("offers no sign-in in a build that does not know the old server", async () => {
  await run([importNotes(null)]);
  expect(screen.queryByLabelText("Email")).toBeNull();
});

it("cannot be closed while it copies", async () => {
  await installOldNotes([note("01-03-2026", "<p>old text</p>")]);
  const stuck = Layer.effect(
    RecordStore,
    Effect.map(RecordStore, (store) => ({ ...store, writeLocal: () => Effect.never })),
  ).pipe(Layer.provide(MemoryRecordStore.layer));
  await run([importNotes(null)], stuck);
  fireEvent.click(copy());
  await screen.findByRole("progressbar", { name: "Notes copied" });
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  fireEvent.keyDown(window, { key: "Escape" });
  await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
  expect(screen.getByRole("progressbar")).toBeTruthy();
});

it("lets the user choose whose notes to copy when several people used this browser", async () => {
  await installOldNotes([note("01-03-2026", "<p>mine</p>")], "aaaaaaaa-1");
  await installOldNotes([note("02-03-2026", "<p>somebody else's</p>")], "bbbbbbbb-2");
  await run([importNotes(null)]);
  expect(copy().disabled).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", { name: /^Old account aaaaaaaa.*1 day/ }));
  await waitFor(() => expect(copy().disabled).toBe(false));
  fireEvent.click(copy());
  await screen.findByText("1 day and 0 images copied and checked.");
  const read = (day: string) =>
    runtime?.runPromise(Effect.flatMap(Journal, (journal) => journal.read(parseDay(day) as Day)));
  expect((await read("01-03-2026"))?.blocks).toEqual(["<p>mine</p>"]);
  expect(await read("02-03-2026")).toBeNull();
  expect(
    screen.getByText("Not copied, because not chosen: Old account bbbbbbbb (1 day with notes)."),
  ).toBeTruthy();
});

it("names the only account in this browser, so that nobody copies another person's notes unknowingly", async () => {
  await installOldNotes([note("01-03-2026", "<p>whose?</p>")], "aaaaaaaa-1");
  await run([importNotes(null)]);
  const choice = screen.getByRole<HTMLInputElement>("checkbox", { name: /^Old account aaaaaaaa/ });
  expect(choice.checked).toBe(true);
  fireEvent.click(choice);
  await waitFor(() => expect(copy().disabled).toBe(true));
  // It can be ticked again.
  fireEvent.click(screen.getByRole("checkbox"));
  await waitFor(() => expect(copy().disabled).toBe(false));
});

it("does not ask whose notes they are when all were written without an account", async () => {
  await installOldNotes([note("01-03-2026", "<p>mine</p>")]);
  await run([importNotes(null)]);
  expect(screen.queryByRole("checkbox")).toBeNull();
});
