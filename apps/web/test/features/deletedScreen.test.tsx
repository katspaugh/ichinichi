// @vitest-environment jsdom
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";
import { deleted } from "../../src/features/deleted";
import { note, run, write } from "./screens";

const div = (text: string) => `<div>${text}</div>`;
const sun = {
  icon: "☀️",
  temperatureHigh: 20,
  temperatureLow: 10,
  unit: "C",
  city: "Athens",
} as const;
const restore = () => screen.queryByRole("button", { name: "Restore" });

it("offers to restore a note that was deleted before the day was opened", async () => {
  await run("/?year=2020", [deleted]);
  await write("01-01-2020", [div("a walk")], sun);
  await write("01-01-2020", []);
  window.history.replaceState(null, "", "/?date=01-01-2020");
  fireEvent.popState(window);
  await screen.findByText("This note was deleted");
  expect(screen.queryByText("a walk")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Restore" }));
  await screen.findByText("a walk");
  await waitFor(() => expect(restore()).toBeNull());
  expect(screen.queryByText("This note was deleted")).toBeNull();
  expect(await note("01-01-2020")).toMatchObject({ blocks: [div("a walk")], weather: sun });
});

it("notices that the open note is deleted, and that it is written again", async () => {
  await run("/?date=01-01-2020", [deleted], { "01-01-2020": [div("a walk")] });
  await screen.findByText("a walk");
  expect(restore()).toBeNull();
  await write("01-01-2020", []);
  await waitFor(() => expect(restore()).not.toBeNull());
  await write("01-01-2020", [div("something else")]);
  await screen.findByText("something else");
  await waitFor(() => expect(restore()).toBeNull());
});

it("looks at each day when one leads straight to the next", async () => {
  await run("/?date=01-01-2020", [deleted], { "01-01-2020": [div("a walk")] });
  await write("02-01-2020", [div("a swim")]);
  await write("02-01-2020", []);
  await screen.findByText("a walk");
  expect(restore()).toBeNull();
  for (const [day, isDeleted] of [
    ["02-01-2020", true],
    ["01-01-2020", false],
    ["02-01-2020", true],
  ] as const) {
    window.history.replaceState(null, "", `/?date=${day}`);
    fireEvent.popState(window);
    if (isDeleted) await screen.findByText("This note was deleted");
    else await screen.findByText("a walk");
    await waitFor(() => expect(restore() !== null).toBe(isDeleted));
  }
});

it("says nothing on a day that never had a note", async () => {
  await run("/?date=01-01-2020", [deleted], { "02-01-2020": [div("a walk")] });
  await write("02-01-2020", []);
  await screen.findByText("Nothing written on this day.");
  expect(restore()).toBeNull();
});
