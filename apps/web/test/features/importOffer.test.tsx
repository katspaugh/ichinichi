// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, expect, it, vi } from "vitest";
import { importNotes } from "../../src/features/import";
import { Intro } from "../../src/features/intro";
import { search } from "../../src/features/search";
import { installOldNotes, oldNote } from "./oldNotes";
import { close, note, run } from "./screens";

vi.setConfig({ testTimeout: 30_000 });

const server = { url: "https://old.example.com", publicKey: "public" };
const intro = { name: "intro", Overlay: Intro };
const open = (knownServer: typeof server | null = server) =>
  run("/", [search, intro, importNotes(knownServer).feature]);

const offer = () => screen.queryByRole("dialog", { name: "Copy your earlier notes" });
const offered = () => screen.findByRole("dialog", { name: "Copy your earlier notes" });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
/** Long enough for an offer to come, if there was one to be made. */
const wait = () => act(() => new Promise((resolve) => setTimeout(resolve, 500)));

const hadAccount = () => localStorage.setItem("dailynote_has_logged_in_v1", "1");

const fetch = vi.fn();
beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  fetch.mockReset().mockRejectedValue(new Error("offline"));
  vi.stubGlobal("fetch", fetch);
});

it("offers the old notes by itself, says what happened, and copies them once agreed", async () => {
  await installOldNotes([oldNote("01-03-2026", "<p>old text</p>")]);
  await open();
  const { textContent } = await offered();
  expect(textContent).toContain("Ichinichi has been rebuilt.");
  expect(textContent).toContain("does not show the notes that you wrote in this browser before December 27, 2026 until you copy them");
  expect(textContent).toContain("Found on this device: 1 day with notes.");
  expect(textContent).toContain("The earlier ones stay as they are.");
  expect(textContent).toMatch(/stays in the settings/);
  expect(await note("01-03-2026")).toBeNull();
  press("Copy notes");
  await screen.findByText("1 day and 0 images copied and checked.");
  expect((await note("01-03-2026"))?.blocks).toEqual(["<p>old text</p>"]);

  // Finished, whether or not anybody presses "Done".
  await close();
  await open();
  await wait();
  expect(offer()).toBeNull();
});

it("does not come back after Not now, but the import stays in the settings", async () => {
  await installOldNotes([oldNote("01-03-2026", "<p>old text</p>")]);
  await open();
  await offered();
  press("Not now");
  await waitFor(() => expect(offer()).toBeNull());
  await close();
  await open();
  await wait();
  expect(offer()).toBeNull();
  press("Open settings");
  fireEvent.click(await screen.findByRole("button", { name: "Copy earlier notes" }));
  // Nobody needs to be told what has happened who came here by themselves.
  expect((await offered()).textContent).not.toContain("Ichinichi has been rebuilt.");
});

it("comes back at the next start if it was only closed, perhaps by accident", async () => {
  await installOldNotes([oldNote("01-03-2026", "<p>old text</p>")]);
  await open();
  await offered();
  fireEvent.keyDown(window, { key: "Escape" });
  await waitFor(() => expect(offer()).toBeNull());
  await close();
  await open();
  await offered();
});

it("comes after the introduction", async () => {
  await installOldNotes([oldNote("01-03-2026", "<p>old text</p>")]);
  localStorage.removeItem("dailynote_intro_seen_v1");
  await open();
  await wait();
  expect(offer()).toBeNull();
  press("Get started");
  await offered();
  expect(screen.queryByRole("dialog", { name: "Welcome to Ichinichi" })).toBeNull();
});

it("waits for a dialog that is open already, and gives way to one that opens", async () => {
  await installOldNotes([oldNote("01-03-2026", "<p>old text</p>")]);
  await open();
  press("Open settings");
  await wait();
  expect(offer()).toBeNull();
  // Where the focus was before the offer came.
  screen.getByRole("button", { name: "Open settings" }).focus();
  press("Close settings");
  expect(await offered()).toBe(document.activeElement);
  fireEvent.click(screen.getByRole("button", { name: "Search notes" }));
  await waitFor(() => expect(offer()).toBeNull());
  await wait();
  const names = screen.getAllByRole("dialog").map((one) => one.getAttribute("aria-label"));
  expect(names).toEqual(["Settings", "Search"]);
  // The offer leaves the focus where the user has put it.
  const found = screen.getByRole("dialog", { name: "Search" });
  expect(found.contains(document.activeElement)).toBe(true);
});

it("shows nothing to somebody new, nor where the old app left nothing", async () => {
  await open();
  await wait();
  expect(offer()).toBeNull();
  await close();
  await installOldNotes([]);
  await open();
  await wait();
  expect(offer()).toBeNull();
});

it("offers text that the old app had not stored in its database yet", async () => {
  // The old app puts it there when the page closes, and stores it at its own next start.
  localStorage.setItem(
    "dailynote_unsaved_edit_v1_ichinichi-local_01-03-2026_tab",
    JSON.stringify({ date: "01-03-2026", content: "<p>last words</p>", base: "" }),
  );
  await open();
  expect((await offered()).textContent).toContain("Found on this device: 1 day with notes.");
  press("Copy notes");
  await screen.findByText("1 day and 0 images copied and checked.");
  expect((await note("01-03-2026"))?.blocks).toEqual(["<p>last words</p>"]);
});

it("leads to the old account if only that may have notes, and asks no server before", async () => {
  hadAccount();
  await open();
  const { textContent } = await offered();
  expect(textContent).toContain("An account from before December 27, 2026 was used in this browser");
  expect(textContent).not.toContain("There are no notes from before December 27, 2026 here");
  expect(screen.getByRole("form", { name: "Did you have an account before December 27, 2026?" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Copy notes" })).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it("leads to the sign-in where there are accounts, and copies here only if that is chosen", async () => {
  await installOldNotes([oldNote("01-03-2026", "<p>old text</p>")]);
  hadAccount();
  const signIn = vi.fn();
  await run("/", [importNotes(server, () => signIn).feature]);
  const welcome = () => screen.queryByRole("dialog", { name: "Welcome back" });
  await waitFor(() => expect(welcome()).toBeTruthy());
  expect(welcome()?.textContent).toContain("Sign in with the email and password you already use");
  expect(screen.queryByLabelText("Email")).toBeNull();
  press("Copy without signing in");
  expect((await offered()).textContent).toContain("Found on this device: 1 day with notes.");
  await close();

  // That was no answer yet, and neither is opening the sign-in.
  for (const times of [1, 2]) {
    await run("/", [importNotes(server, () => signIn).feature]);
    await waitFor(() => expect(welcome()).toBeTruthy());
    press("Sign in");
    await waitFor(() => expect(welcome()).toBeNull());
    expect(signIn).toHaveBeenCalledTimes(times);
    await close();
  }
  // Somebody who is signed in already has only the form here.
  await run("/", [importNotes(server, () => null).feature]);
  await offered();
  expect(screen.getByLabelText("Email")).toBeTruthy();
  expect(fetch).not.toHaveBeenCalled();
});

it("does not speak of signing in to somebody who never had an account", async () => {
  await installOldNotes([oldNote("01-03-2026", "<p>old text</p>")]);
  await run("/", [importNotes(server, () => vi.fn()).feature]);
  expect((await offered()).textContent).toContain("Found on this device: 1 day with notes.");
  expect(screen.getByRole("button", { name: "Copy notes" })).toBeTruthy();
});

it("comes back for an old account whose import was cut off, where the old app was never used", async () => {
  // As the import leaves it when the page closes. See `importService.test.ts`.
  localStorage.setItem("ichinichi_import_settled_v1", "0");
  await open();
  await offered();
  expect(screen.getByRole("form", { name: "Did you have an account before December 27, 2026?" })).toBeTruthy();
});

it("does the same in a browser that does not list its databases", async () => {
  await installOldNotes([oldNote("01-03-2026", "<p>old text</p>")]);
  hadAccount();
  vi.spyOn(indexedDB, "databases").mockRejectedValue(new Error("refused"));
  await open();
  const { textContent } = await offered();
  expect(textContent).toContain("This browser does not show what was stored on this device before December 27, 2026");
  expect(textContent).toContain("Nothing there was changed.");
  expect(screen.getByLabelText("Email")).toBeTruthy();
});

it("promises no sign-in in a build that does not know the old server", async () => {
  hadAccount();
  await open(null);
  const { textContent } = await offered();
  expect(textContent).toContain("cannot reach the previous server");
  // The import there still copies from the device, and says no more than that.
  expect(textContent).toContain("stays in the settings, for notes on this device");
  expect(screen.queryByLabelText("Email")).toBeNull();
  expect(screen.queryByRole("button", { name: "Not now" })).toBeNull();
  press("OK");
  await waitFor(() => expect(offer()).toBeNull());
  await close();
  await open(null);
  await wait();
  expect(offer()).toBeNull();
});

const notInSettings = async () => {
  press("Open settings");
  await wait();
  expect(screen.queryByRole("button", { name: "Copy earlier notes" })).toBeNull();
  press("Close settings");
};

it("is in the settings only while there is something to copy", async () => {
  await open();
  await wait();
  await notInSettings();
  await close();

  await installOldNotes([oldNote("01-03-2026", "<p>old text</p>")]);
  await open();
  await offered();
  press("Not now");
  await waitFor(() => expect(offer()).toBeNull());
  press("Open settings");
  fireEvent.click(await screen.findByRole("button", { name: "Copy earlier notes" }));
  fireEvent.click(await screen.findByRole("button", { name: "Copy notes" }));
  await screen.findByText("1 day and 0 images copied and checked.");
  expect(offer()?.textContent).not.toContain("You can copy again");
  press("Done");
  await waitFor(() => expect(offer()).toBeNull());
  await notInSettings();
  await close();
  await open();
  await wait();
  await notInSettings();
});

it("stays in the settings if an account was used here whose notes nobody has fetched", async () => {
  await installOldNotes([oldNote("01-03-2026", "<p>old text</p>")]);
  hadAccount();
  await open();
  await offered();
  press("Copy notes");
  await screen.findByText("1 day and 0 images copied and checked.");
  press("Done");
  await waitFor(() => expect(offer()).toBeNull());
  press("Open settings");
  await screen.findByRole("button", { name: "Copy earlier notes" });
});
