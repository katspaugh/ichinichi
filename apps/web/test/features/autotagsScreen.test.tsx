// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { autotags } from "../../src/features/autotags";
import { habits } from "../../src/features/habits";
import { useDayTypes } from "../../src/features/habits/useDayTypes";
import { search } from "../../src/features/search";
import { fakeModel, found } from "./fakeModel";
import { run, write } from "./screens";

const consent = "ichinichi_auto_tags_model_v1";
const div = (text: string) => `<div>${text}</div>`;
const notes = { "01-01-2020": [div("jogged for an hour")], "02-01-2020": [div("tea")] };
const features = [search, autotags, habits];
const agree = () =>
  fireEvent.click(screen.getByRole("switch", { name: "Find activities in notes", hidden: true }));

const sealed = () =>
  Object.keys(localStorage).filter((name) => name.startsWith("ichinichi_sealed_v1"));

let model: ReturnType<typeof fakeModel>;
let answer: (text: string) => unknown;
beforeEach(() => {
  answer = (text) => found(...(text.includes("jogged") ? ["run"] : []));
  model = fakeModel((text) => answer(text));
  vi.stubGlobal(
    "Worker",
    vi.fn(function () {
      return model.createWorker();
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("does nothing until the user agrees", async () => {
  await run("/?date=05-01-2020", features, notes);
  const text = screen.getByText(/About 90 MB are downloaded/);
  expect(text.textContent).toMatch(/Your notes stay on this device/);
  await act(() => new Promise((done) => setTimeout(done, 50)));
  expect(model.workers).toHaveLength(0);
  expect(localStorage.getItem(consent)).toBeNull();
});

it("finds activities, which count as section types in habits and search", async () => {
  await run("/?date=05-01-2020", features, notes);
  agree();
  await screen.findByText("Up to date. Found days are estimates.");
  expect(model.workers).toHaveLength(1);
  expect(model.workers[0].texts).toEqual(["tea", "jogged for an hour"]);
  expect(localStorage.getItem(consent)).toBe("enabled");
  expect(JSON.stringify({ ...localStorage })).not.toMatch(/jogged|\brun\b/);

  fireEvent.click(await screen.findByRole("button", { name: "run, 1 day", hidden: true }));
  await screen.findByText("1 note found");
  expect(screen.getByRole("option").textContent).toContain("jogged");
});

it("does not ask the model again after a restart, and forgets the tags when switched off", async () => {
  await run("/?date=05-01-2020", features, notes);
  agree();
  await screen.findByText(/Up to date/);
  await waitFor(() => expect(JSON.stringify({ ...localStorage })).toMatch(/ichinichi_sealed_v1/));
  agree();
  await waitFor(() => expect(screen.queryByRole("button", { name: /^run,/, hidden: true })).toBeNull());
  expect(model.workers[0].isEnded).toBe(true);
  expect(localStorage.getItem(consent)).toBeNull();
  agree();
  await screen.findByRole("button", { name: "run, 1 day", hidden: true });
  expect(model.workers).toHaveLength(1);
});

it("says so when the model cannot be loaded, and tries again", async () => {
  answer = () => ({ type: "error" });
  await run("/?date=05-01-2020", features, notes);
  agree();
  await screen.findByText(/could not be loaded/);
  answer = () => found();
  fireEvent.click(screen.getByRole("button", { name: "Try again", hidden: true }));
  await screen.findByText(/Up to date/);
});

it("says so when results cannot be stored, and stores them on request", async () => {
  await run("/?date=05-01-2020", features, notes);
  const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("full", "QuotaExceededError");
  });
  agree();
  await screen.findByText(/Paused\. .*out of space/);
  expect(sealed()).toHaveLength(0);
  full.mockRestore();
  fireEvent.click(screen.getByRole("button", { name: "Try again", hidden: true }));
  await screen.findByText(/Up to date/);
  await waitFor(() => expect(sealed()).toHaveLength(1));
});

it("starts afresh when stored results cannot be read", async () => {
  await run("/?date=05-01-2020", features, notes);
  agree();
  await screen.findByText(/Up to date/);
  await waitFor(() => expect(sealed()).toHaveLength(1));
  agree();
  await waitFor(() => expect(screen.queryByText(/Up to date/)).toBeNull());
  localStorage.setItem(sealed()[0], "damaged");
  agree();
  await screen.findByRole("button", { name: "run, 1 day", hidden: true });
  await waitFor(() => expect(localStorage.getItem(sealed()[0])).not.toBe("damaged"));
});

it("leaves no trace of notes and tags, also when the model fails", async () => {
  const logged: unknown[] = [];
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, method).mockImplementation((...all) => void logged.push(...all));
  }
  const fetched = vi.spyOn(globalThis, "fetch");
  await run("/?date=05-01-2020", features, { "01-01-2020": [div("jogged with wordofnote")] });
  agree();
  await screen.findByText(/Up to date/);
  answer = () => ({ type: "error", message: "wordofnote" });
  await write("03-01-2020", [div("again wordofnote")]);
  await screen.findByText(/could not be loaded/);
  const traces = [JSON.stringify({ ...localStorage }), window.location.href, ...logged.map(String)];
  expect(traces.join("\n")).not.toMatch(/wordof|jogged|\brun\b/);
  expect(fetched).not.toHaveBeenCalled();
});

it("ends the model in the middle of a note when it is switched off", async () => {
  answer = () => undefined;
  await run("/?date=05-01-2020", features, notes);
  agree();
  await screen.findByText("Passage 1/1");
  agree();
  await waitFor(() => expect(model.workers[0].isEnded).toBe(true));
  // An answer that comes too late changes nothing.
  act(() => model.workers[0].say(found("run")));
  expect(screen.queryByRole("button", { name: /^run,/, hidden: true })).toBeNull();
  expect(model.workers).toHaveLength(1);
});

it("counts only notes with text", async () => {
  answer = () => undefined;
  await run("/?date=05-01-2020", features, { ...notes, "03-01-2020": ['<div><img alt=""></div>'] });
  agree();
  await screen.findByText("Looking at note 1 of 2");
});

it("draws the habits again for new tags, not for each word from the model", async () => {
  let isSilent = true;
  answer = () => (isSilent ? undefined : found("run"));
  let draws = 0;
  const DayExtra = () => {
    useDayTypes();
    draws++;
    return null;
  };
  await run("/?date=05-01-2020", [...features, { name: "probe", DayExtra }], {
    "01-01-2020": [div("jogged")],
  });
  agree();
  await screen.findByText("Passage 1/1");
  const before = draws;
  for (let i = 0; i < 5; i++) {
    act(() => model.workers[0].say({ type: "progress", message: `Passage ${i}` }));
    await screen.findByText(`Passage ${i}`);
  }
  expect(draws).toBe(before);
  isSilent = false;
  act(() => model.workers[0].say(found("run")));
  await waitFor(() => expect(draws).toBeGreaterThan(before));
});
