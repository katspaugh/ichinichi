// @vitest-environment jsdom
import { dayFromDate } from "@ichinichi/core";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";
import { habits } from "../../src/features/habits";
import { search } from "../../src/features/search";
import { hueOf } from "../../src/features/habits/habits";
import { run, write } from "./screens";

const section = (type: string) => `<div data-section-type="${type}">+${type}</div>`;
const today = dayFromDate(new Date());
const pin = (type: string) =>
  screen.findByRole("switch", { name: `Track ${type} as a habit`, hidden: true });

it("lists the section types of notes in the settings, and pins them", async () => {
  await run("/?date=05-01-2020", [habits], {
    "01-01-2020": [section("run"), section("read")],
    "02-01-2020": [section("run")],
  });
  expect((await pin("run")).getAttribute("aria-checked")).toBe("false");
  await screen.findByRole("button", { name: "run, 2 days", hidden: true });
  await screen.findByRole("button", { name: "read, 1 day", hidden: true });
  expect(document.querySelector('[role="button"] [data-hue-slot]')).toBeNull();

  fireEvent.click(await pin("run"));
  const cell = await waitFor(() =>
    screen.getByRole("button", { name: "Wednesday, January 1, 2020, has note, habit: run" }),
  );
  expect(cell.querySelector(`[data-hue-slot="${hueOf("run")}"]`)).toBeTruthy();
  const isOn = async () => (await pin("run")).getAttribute("aria-checked");
  await waitFor(async () => expect(await isOn()).toBe("true"));
  expect(JSON.stringify({ ...localStorage })).not.toMatch(/\brun\b/);
});

it("says how to begin while there are none", async () => {
  await run("/?date=05-01-2020", [habits]);
  expect(screen.getByText(/No activity tags yet/)).toBeTruthy();
});

it("opens the notes of a type in the search, in place of the settings", async () => {
  await run("/?date=05-01-2020", [habits, search], { "01-01-2020": [section("run")] });
  fireEvent.click(screen.getByRole("button", { name: "Open settings" }));
  fireEvent.click(await screen.findByRole("button", { name: "run, 1 day", hidden: true }));
  const input = await screen.findByRole("combobox");
  expect(input.getAttribute("placeholder")).toBe("Search within run...");
  await screen.findByText("1 note found");
  expect(document.querySelector('[aria-label="Settings"]')?.hasAttribute("inert")).toBe(true);
});

it("shows streaks today, and follows the note", async () => {
  await run(`/?date=${today}`, [habits], { [today]: [section("run")] });
  expect(screen.queryByLabelText("Habit streaks")).toBeNull();
  fireEvent.click(await pin("run"));
  const streaks = () => screen.getByLabelText("Habit streaks").textContent;
  await waitFor(() => expect(streaks()).toBe("1 run"));
  await write(today, ["<div>walked</div>"]);
  await waitFor(() => expect(streaks()).toBe("0 run"));
});

it("starts a section with a chip, which is filled once the habit is done", { timeout: 20_000 }, async () => {
  await run(`/?date=${today}`, [habits], { "01-01-2020": [section("read")] });
  expect(screen.queryByRole("group", { name: "Habits" })).toBeNull();
  fireEvent.click(await pin("read"));
  fireEvent.click(await screen.findByRole("button", { name: "read" }));
  const box = screen.getByRole("textbox", { name: "New entry" });
  await waitFor(() => expect(box.textContent).toBe("+read"));
  expect(box.querySelector('[data-section-type="read"]')).toBeTruthy();
  expect(document.activeElement).toBe(box);
  // The entry is stored a moment after the last change, later on a busy computer.
  await screen.findByRole("button", { name: "read, done today" }, { timeout: 10_000 });
});

it("shows neither streaks nor chips on another day", async () => {
  await run("/?date=01-01-2020", [habits], { "01-01-2020": [section("run")] });
  fireEvent.click(await pin("run"));
  await waitFor(() => expect(document.querySelector("[data-hue-slot]")).toBeTruthy());
  expect(screen.queryByLabelText("Habit streaks")).toBeNull();
  expect(screen.queryByRole("group", { name: "Habits" })).toBeNull();
});
