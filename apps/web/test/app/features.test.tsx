// @vitest-environment jsdom
import { Journal } from "@ichinichi/journal";
import { FakeCrypto, MemoryRecordStore } from "@ichinichi/testing";
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import { Context, Effect, Layer } from "effect";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { features as shipped } from "../../src/app/features";
import { start } from "../../src/app/start";
import { useService } from "../../src/platform/runtime";
import type { Feature } from "../../src/ui/feature";

class Greeting extends Context.Service<Greeting, string>()("test/Greeting") {}

const Crashing = () => {
  throw new Error("broken feature");
};
const sample: Feature = {
  name: "sample",
  layer: Layer.effect(
    Greeting,
    Journal.use((journal) => Effect.succeed(`has a journal: ${"read" in journal}`)),
  ),
  HeaderAction: () => <button>{useService(Greeting)}</button>,
  SettingsSection: () => <p>sample settings</p>,
  useMarks: () => (_, types) => types.map((label) => ({ label, hue: 3 })),
  DayHeader: ({ day }) => <p>header of {day}</p>,
  DayExtra: ({ note }) => <p>weather: {note?.weather?.city ?? "none"}</p>,
  Overlay: () => <p>sample overlay</p>,
};

let runtime: Awaited<ReturnType<typeof start>> | undefined;
const run = async (address: string, features: ReadonlyArray<Feature>) => {
  window.history.replaceState(null, "", address);
  const root = document.createElement("div");
  document.body.replaceChildren(root);
  await act(async () => {
    runtime = await start(root, Layer.mergeAll(MemoryRecordStore.layer, FakeCrypto.layer()), features);
  });
  return runtime as NonNullable<typeof runtime>;
};

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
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
      Journal.use((journal) =>
        journal.write(day, { blocks: [`<div data-section-type="run">+run</div>`] }, null),
      ),
    ),
  );
  await waitFor(() => screen.getByRole("button", { name: /January 2, 2020, has note, habits: run/ }));
});

it("keeps the app running when a feature crashes", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  await run("/?date=01-01-2020", [
    { name: "broken", HeaderAction: Crashing, DayExtra: Crashing, Overlay: Crashing, SettingsSection: Crashing },
  ]);
  await waitFor(() => screen.getByText("Nothing written on this day."));
  expect(screen.getByRole("button", { name: "Open settings" })).toBeTruthy();
});
