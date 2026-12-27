import { parseDay, type Day } from "@ichinichi/core";
import { describe, expect, it } from "vitest";
import { machine, type NavigationState } from "../../src/features/navigation/machine";

const day = (text: string) => parseDay(text) as Day;
const today = day("26-12-2026");
const start = (address: string, options: { lastView?: "day" | "year"; introSeen?: boolean } = {}) =>
  machine({ address, today, lastView: "year", introSeen: true, ...options });
const onYear: NavigationState = { _tag: "Year", today, year: 2026, intro: false };
const { transition } = start("");

describe("the first address", () => {
  it.each([
    ["#date=01-02-2025", { _tag: "Day", today, day: "01-02-2025" }, undefined],
    ["#year=2024", { _tag: "Year", today, year: 2024, intro: false }, undefined],
    ["", { _tag: "Year", today, year: 2026, intro: false }, undefined],
    ["#date=27-12-2026", { _tag: "Day", today, day: today }, "#date=26-12-2026"],
    ["#date=30-02-2026", { _tag: "Day", today, day: today }, "#date=26-12-2026"],
    ["?month=2023-04", { _tag: "Year", today, year: 2023, intro: false }, "#year=2023"],
    ["?month=soon", { _tag: "Year", today, year: 2026, intro: false }, "#year=2026"],
    ["#year=soon", { _tag: "Year", today, year: 2026, intro: false }, "#year=2026"],
    // The form that the current app uses. It would send the day to the server at every load.
    ["?date=01-02-2025", { _tag: "Day", today, day: "01-02-2025" }, "#date=01-02-2025"],
    ["?year=2024", { _tag: "Year", today, year: 2024, intro: false }, "#year=2024"],
    ["?year=2024#date=01-02-2025", { _tag: "Day", today, day: "01-02-2025" }, "#date=01-02-2025"],
    // Not ours. The account takes such a link before this, and none of it is ever a day.
    ["#access_token=01-02-2025&type=recovery", { _tag: "Year", today, year: 2026, intro: false }, undefined],
  ])("%s", (address, state, corrected) => {
    const [first, commands = []] = start(address).initial;
    expect(first).toEqual(state);
    expect(commands).toEqual(corrected ? [{ _tag: "Replace", address: corrected }] : []);
  });

  it("opens today for someone who last looked at a day", () => {
    expect(start("", { lastView: "day" }).initial).toEqual([
      { _tag: "Day", today, day: today },
      [{ _tag: "Replace", address: "#date=26-12-2026" }],
    ]);
  });

  it("introduces the app once, and only when no page was asked for", () => {
    const intro = { ...onYear, intro: true };
    expect(start("", { introSeen: false }).initial[0]).toEqual(intro);
    expect(start("", { introSeen: false, lastView: "day" }).initial).toEqual([intro, []]);
    expect(start("#year=2026", { introSeen: false }).initial[0]).toEqual(onYear);
  });
});

describe("moving around", () => {
  it("opens a day, adds it to the history and remembers the view", () => {
    expect(transition(onYear, { _tag: "DayOpened", day: day("01-12-2026") })).toEqual([
      { _tag: "Day", today, day: "01-12-2026" },
      [
        { _tag: "Push", address: "#date=01-12-2026" },
        { _tag: "Remember", view: "day" },
      ],
    ]);
  });

  it("never opens a future day", () => {
    expect(transition(onYear, { _tag: "DayOpened", day: day("27-12-2026") })).toEqual([onYear]);
  });

  it("adds nothing to the history when the day is already open", () => {
    const open: NavigationState = { _tag: "Day", today, day: today };
    expect(transition(open, { _tag: "DayOpened", day: today })).toEqual([open]);
  });

  it("returns from a day to its year", () => {
    const open: NavigationState = { _tag: "Day", today, day: day("01-02-2024") };
    expect(transition(open, { _tag: "YearOpened" })).toEqual([
      { _tag: "Year", today, year: 2024, intro: false },
      [
        { _tag: "Push", address: "#year=2024" },
        { _tag: "Remember", view: "year" },
      ],
    ]);
  });

  it("follows back and forward without adding to the history", () => {
    expect(transition(onYear, { _tag: "AddressChanged", address: "#date=01-02-2025" })).toEqual([
      { _tag: "Day", today, day: "01-02-2025" },
      [],
    ]);
  });

  it("goes back to the plain address as the current year, whatever was seen last", () => {
    const open: NavigationState = { _tag: "Day", today, day: today };
    expect(transition(open, { _tag: "AddressChanged", address: "" })).toEqual([onYear, []]);
  });
});

describe("midnight", () => {
  const tomorrow = day("27-12-2026");

  it("keeps the page and lets the new day be opened", () => {
    const open: NavigationState = { _tag: "Day", today, day: today };
    const [later] = transition(open, { _tag: "DayPassed", today: tomorrow });
    expect(later).toEqual({ _tag: "Day", today: tomorrow, day: today });
    expect(transition(later, { _tag: "DayOpened", day: tomorrow })[0]).toMatchObject({
      day: tomorrow,
    });
  });
});

describe("the introduction", () => {
  it("closes for good", () => {
    expect(transition({ ...onYear, intro: true }, { _tag: "IntroClosed" })).toEqual([
      onYear,
      [{ _tag: "RememberIntro" }],
    ]);
  });

  it("ignores a second click", () => {
    expect(transition(onYear, { _tag: "IntroClosed" })).toEqual([onYear]);
  });
});
