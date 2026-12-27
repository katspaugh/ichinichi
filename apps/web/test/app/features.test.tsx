// @vitest-environment jsdom
import { RecordStore, StoreFull } from "@ichinichi/contracts";
import { dayFromDate, sectionTypes } from "@ichinichi/core";
import { Journal } from "@ichinichi/journal";
import { FakeCrypto, MemoryBlobStore, MemoryRecordStore } from "@ichinichi/testing";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { Context, Effect, Layer } from "effect";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { features as shipped } from "../../src/app/features";
import { Editors } from "../../src/features/editor";
import { start } from "../../src/app/start";
import { useService } from "../../src/platform/runtime";
import type { Feature } from "../../src/ui/feature";
import { newSection } from "../../src/ui/sections";

class Greeting extends Context.Service<Greeting, string>()("test/Greeting") {}

const Crashing = () => {
  throw new Error("broken feature");
};
const sample: Feature = {
  name: "sample",
  layer: Layer.effect(
    Greeting,
    Effect.flatMap(Journal, (journal) => Effect.succeed(`has a journal: ${"read" in journal}`)),
  ),
  HeaderAction: () => <button>{useService(Greeting)}</button>,
  SettingsSection: () => <p>sample settings</p>,
  useMarks: () => (_, types) => types.map((label) => ({ label, hue: 3 })),
  DayHeader: ({ day }) => <p>header of {day}</p>,
  DayExtra: ({ note }) => <p>weather: {note?.weather?.city ?? "none"}</p>,
  Overlay: () => <p>sample overlay</p>,
};

let runtime: Awaited<ReturnType<typeof start>> | undefined;
const run = async (
  address: string,
  features: ReadonlyArray<Feature>,
  store: Layer.Layer<RecordStore> = MemoryRecordStore.layer,
) => {
  window.history.replaceState(null, "", address);
  const root = document.createElement("div");
  document.body.replaceChildren(root);
  await act(async () => {
    const storage = Layer.mergeAll(store, MemoryBlobStore.layer, FakeCrypto.layer());
    runtime = await start(root, storage, features);
  });
  return runtime as NonNullable<typeof runtime>;
};

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  // The app's own features ask for the weather. No test may reach the network.
  vi.stubGlobal("fetch", () => Promise.reject(new TypeError("offline")));
  localStorage.setItem("dailynote_intro_seen_v1", "1");
});
afterEach(async () => {
  cleanup();
  await runtime?.dispose();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("draws a feature in every slot, with its own services", async () => {
  const app = await run("/?date=01-01-2020", [...shipped, sample]);
  expect(screen.getByRole("button", { name: "has a journal: true" })).toBeTruthy();
  expect(screen.getByText("sample settings")).toBeTruthy();
  expect(screen.getByText("sample overlay")).toBeTruthy();
  await waitFor(() => screen.getByText("weather: none"));
  expect(screen.getByText("header of 01-01-2020")).toBeTruthy();
  const { parseDay } = await import("@ichinichi/core");
  const day = parseDay("02-01-2020");
  if (!day) throw new Error("not a day");
  await act(() =>
    app.runPromise(
      Effect.flatMap(Journal, (journal) =>
        journal.write(day, { blocks: [`<div data-section-type="run">+run</div>`] }, null),
      ),
    ),
  );
  await waitFor(() => screen.getByRole("button", { name: /January 2, 2020, has note, run/ }));
});

it("keeps the app running when a feature crashes", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  await run("/?date=01-01-2020", [
    { name: "broken", HeaderAction: Crashing, DayExtra: Crashing, Overlay: Crashing, SettingsSection: Crashing },
  ]);
  await waitFor(() => screen.getByText("Nothing written on this day."));
  expect(screen.getByRole("button", { name: "Open settings" })).toBeTruthy();
});

it("keeps the day on screen when a feature's dots, day header or services fail", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const app = await run("/?date=01-01-2020", [
    { name: "hook", useMarks: Crashing },
    {
      name: "marks",
      useMarks: () => () => {
        throw new Error("broken marks");
      },
    },
    { name: "header", DayHeader: Crashing },
    { name: "failing", layer: Layer.effectDiscard(Effect.fail(new StoreFull())) },
    { name: "dying", layer: Layer.effectDiscard(Effect.die("broken layer")) },
    { name: "working", useMarks: () => () => [{ label: "fine", hue: 1 }] },
  ]);
  await waitFor(() => screen.getByText("Nothing written on this day."));
  expect(screen.getByRole("heading", { name: /January 1, 2020/ })).toBeTruthy();
  const { parseDay } = await import("@ichinichi/core");
  const day = parseDay("02-01-2020");
  if (!day) throw new Error("not a day");
  await act(() =>
    app.runPromise(
      Effect.flatMap(Journal, (journal) => journal.write(day, { blocks: ["<div>x</div>"] }, null)),
    ),
  );
  await waitFor(() => screen.getByRole("button", { name: /January 2, 2020.*fine/ }));
});

it("gives a feature a day only once it is read", async () => {
  const notes: unknown[] = [];
  const DayHeader: Feature["DayHeader"] = ({ note }) => {
    notes.push(note?.blocks);
    return null;
  };
  const store = await run("/", []);
  const { parseDay } = await import("@ichinichi/core");
  const day = parseDay("01-01-2020");
  if (!day) throw new Error("not a day");
  const kept = Context.get(await store.runPromise(Effect.context<RecordStore>()), RecordStore);
  const slow = Layer.succeed(RecordStore, {
    ...kept,
    get: (id) => Effect.delay(kept.get(id), 100),
  });
  await store.runPromise(
    Effect.flatMap(Journal, (journal) => journal.write(day, { blocks: ["<div>kept</div>"] }, null)),
  );
  await run("/?date=01-01-2020", [{ name: "weather", DayHeader }], slow);
  await waitFor(() => screen.getByText("kept"));
  expect(notes.every((blocks) => blocks !== undefined)).toBe(true);
});

it("starts in a browser that reports a language nobody knows", async () => {
  vi.spyOn(navigator, "language", "get").mockReturnValue("en-US@posix");
  await run("/?date=01-01-2020", []);
  await waitFor(() => screen.getByText("Nothing written on this day."));
});

it("marks a day without a note, in the feature's own words", async () => {
  await run("/?date=01-01-2020", [
    { name: "birthdays", useMarks: () => () => [{ label: "birthday of Anna", hue: 2 }] },
  ]);
  const cell = await waitFor(() =>
    screen.getByLabelText("Thursday, January 2, 2020, birthday of Anna"),
  );
  expect(cell.querySelectorAll("[data-hue-slot]")).toHaveLength(1);
});

it("does not blame a feature's dots for a page that crashes, and lets the user try again", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  let isBroken = true;
  const bad = null as unknown as { label: string; hue: 1 };
  await run("/?date=01-01-2020", [
    { name: "bad data", useMarks: () => () => [isBroken ? bad : { label: "fine", hue: 1 }] },
  ]);
  await waitFor(() => screen.getByText("This page could not be shown"));
  isBroken = false;
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => screen.getByText("Nothing written on this day."));
  expect(screen.getAllByLabelText(/, fine$/).length).toBeGreaterThan(0);
});

it("lets a feature begin a section in the box for a new entry, on today only", async () => {
  const chips: Feature = {
    name: "chips",
    DayExtra: ({ addToNewEntry }) => (
      <button disabled={!addToNewEntry} onClick={() => addToNewEntry?.(newSection("run"))}>
        run
      </button>
    ),
  };
  const today = dayFromDate(new Date());
  const app = await run(`/?date=${today}`, [chips]);
  fireEvent.click(await waitFor(() => screen.getByRole("button", { name: "run" })));
  const box = screen.getByRole("textbox", { name: "New entry" });
  expect(box.innerHTML).toBe(`<div data-section-type="run">+run</div><div><br></div>`);
  expect(document.activeElement).toBe(box);
  // In the card of the box, not under it.
  expect(box.parentElement?.contains(screen.getByRole("button", { name: "run" }))).toBe(true);
  await waitFor(async () => {
    const note = await app.runPromise(Effect.flatMap(Journal, (journal) => journal.read(today)));
    expect(sectionTypes(note?.blocks ?? [])).toEqual(["run"]);
  });
  cleanup();
  await run("/?date=01-01-2020", [chips]);
  const button = await waitFor(() => screen.getByRole("button", { name: "run" }));
  expect(button.hasAttribute("disabled")).toBe(true);
});

it("lets a feature's services store everything, for example to sign out", async () => {
  let signOut = Effect.succeed("no layer");
  const today = dayFromDate(new Date());
  const app = await run(`/?date=${today}`, [
    {
      name: "account",
      layer: Layer.effectDiscard(
        Effect.gen(function* () {
          const [editors, journal] = [yield* Editors, yield* Journal];
          signOut = editors.storeAll.pipe(
            Effect.andThen(journal.read(today)),
            Effect.map((note) => note?.blocks.at(-1) ?? "nothing"),
            Effect.orDie,
          );
        }),
      ),
    },
  ]);
  const box = await waitFor(() => screen.getByRole("textbox", { name: "New entry" }));
  box.innerHTML = "<div>precious</div>";
  fireEvent.input(box);
  expect(await app.runPromise(signOut)).toBe("<div>precious</div>");
});
