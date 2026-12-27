// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import { search } from "../../src/features/search";
import { run, write } from "./screens";

const div = (text: string) => `<div>${text}</div>`;
const input = () => screen.getByRole("combobox", { name: "Search notes" });
const type = (text: string) => fireEvent.change(input(), { target: { value: text } });
const press = (key: string) => fireEvent.keyDown(input(), { key });
const options = () => screen.getAllByRole("option");
const openIt = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Search notes" }));
  await waitFor(input);
};

beforeEach(() =>
  run("/?date=05-01-2020", [search], {
    "01-01-2020": [div("A walk in the Park")],
    "02-01-2020": [div("rain"), div("park again")],
    "03-01-2020": [div("at home")],
  }),
);

it("opens with the button and with Ctrl or Cmd and K, and takes the focus", async () => {
  expect(screen.queryByRole("dialog", { name: "Search" })).toBeNull();
  await openIt();
  expect(document.activeElement).toBe(input());
  press("Escape");
  await waitFor(() => expect(screen.queryByRole("combobox")).toBeNull());
  for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
    expect(fireEvent.keyDown(window, { key: "k", ...modifier })).toBe(false);
    await waitFor(input);
    press("Escape");
    await waitFor(() => expect(screen.queryByRole("combobox")).toBeNull());
  }
  fireEvent.keyDown(window, { key: "k" });
  expect(screen.queryByRole("combobox")).toBeNull();
});

it("shows how many notes were found, their dates, and the match", async () => {
  await openIt();
  type("park");
  await waitFor(() => screen.getByText("2 notes found"));
  expect(options().map((option) => option.textContent)).toEqual([
    "Thursday, January 22020rain park again",
    "Wednesday, January 12020A walk in the Park",
  ]);
  expect([...document.querySelectorAll("mark")].map((mark) => mark.textContent)).toEqual([
    "park",
    "Park",
  ]);
  type("home");
  await waitFor(() => screen.getByText("1 note found"));
  type("xyz");
  await waitFor(() => screen.getByText("No notes found matching “xyz”"));
});

it("is used with the arrow keys and Enter", async () => {
  await openIt();
  type("park");
  await waitFor(() => expect(options()[0].getAttribute("aria-selected")).toBe("true"));
  press("ArrowDown");
  await waitFor(() => expect(options()[1].getAttribute("aria-selected")).toBe("true"));
  expect(input().getAttribute("aria-activedescendant")).toBe(options()[1].id);
  press("Enter");
  await waitFor(() => screen.getByRole("heading", { name: /January 1, 2020/ }));
  expect(screen.queryByRole("combobox")).toBeNull();
});

it("leaves Enter to the keyboard while a character is being composed", async () => {
  await openIt();
  type("park");
  await waitFor(options);
  fireEvent.keyDown(input(), { key: "Enter", isComposing: true });
  await act(() => new Promise((done) => setTimeout(done, 20)));
  expect(input()).toBeTruthy();
});

it("opens a result that is clicked, and closes with a click beside it", async () => {
  await openIt();
  fireEvent.click(screen.getByRole("dialog", { name: "Search" }));
  await waitFor(() => expect(screen.queryByRole("combobox")).toBeNull());
  await openIt();
  type("home");
  await waitFor(options);
  fireEvent.click(options()[0]);
  await waitFor(() => screen.getByRole("heading", { name: /January 3, 2020/ }));
});

it("keeps up with changes while it is open", async () => {
  await openIt();
  type("park");
  await waitFor(() => screen.getByText("2 notes found"));
  await write("03-01-2020", [div("the park is closed")]);
  await waitFor(() => screen.getByText("3 notes found"));
});
