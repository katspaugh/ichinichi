import { parseDay, type Day } from "@ichinichi/core";
import { describe, expect, it } from "vitest";
import { StoreFull } from "@ichinichi/contracts";
import {
  latestIn,
  machine,
  neighbours,
  type CalendarState,
} from "../../src/features/calendar/machine";
import { cellLabel, weekdays, weeksOf } from "../../src/features/calendar/grid";

const day = (text: string) => parseDay(text) as Day;
const [first, second] = [day("01-12-2026"), day("02-12-2026")];
const ready = (...days: Day[]): CalendarState => ({
  _tag: "Ready",
  notes: new Map(days.map((d) => [d, []])),
});
const { transition } = machine;

describe("calendar machine", () => {
  it("lists the days at start", () => {
    expect(machine.initial).toEqual([{ _tag: "Loading", notes: new Map(), changed: new Set() }, [{ _tag: "List" }]]);
  });

  it("reads again what changed while the list was loading", () => {
    const [loading] = transition(machine.initial[0], { _tag: "Changed", day: second });
    const [state, commands] = transition(loading, {
      _tag: "Listed",
      days: [{ day: first, sectionTypes: ["run"] }],
    });
    expect(state).toEqual({ _tag: "Ready", notes: new Map([[first, ["run"]]]) });
    expect(commands).toEqual([{ _tag: "Look", key: "look:02-12-2026", day: second }]);
  });

  it("looks at a day that changed, and marks it", () => {
    const [state, commands] = transition(ready(first), { _tag: "Changed", day: second });
    expect(commands).toEqual([{ _tag: "Look", key: "look:02-12-2026", day: second }]);
    expect(transition(state, { _tag: "Looked", day: second, sectionTypes: ["run"] })[0]).toEqual({
      _tag: "Ready",
      notes: new Map([
        [first, []],
        [second, ["run"]],
      ]),
    });
  });

  it("removes the mark of a cleared note", () => {
    expect(
      transition(ready(first), { _tag: "Looked", day: first, sectionTypes: null })[0],
    ).toEqual(ready());
  });

  it("lists again after sleeping, and keeps the marks meanwhile", () => {
    const [state, commands] = transition(ready(first), { _tag: "Woke" });
    expect(state).toEqual({ _tag: "Loading", notes: new Map([[first, []]]), changed: new Set() });
    expect(commands).toEqual([{ _tag: "List" }]);
    const listed = { _tag: "Listed", days: [{ day: second, sectionTypes: [] }] } as const;
    expect(transition(state, listed)[0]).toEqual(ready(second));
    expect(transition(state, { _tag: "ListFailed", error: new StoreFull() })[0]).toEqual(ready(first));
    expect(transition(state, { _tag: "Woke" })).toEqual([state]);
  });

  it("looks at the days that changed while listing them failed", () => {
    const [woken] = transition(ready(first), { _tag: "Woke" });
    const [changed] = transition(woken, { _tag: "Changed", day: first });
    const [state, commands] = transition(changed, { _tag: "ListFailed", error: new StoreFull() });
    expect(state).toEqual(ready(first));
    expect(commands).toEqual([{ _tag: "Look", key: `look:${first}`, day: first }]);
  });

  it("can try again after the list failed", () => {
    const [failed] = transition(machine.initial[0], { _tag: "ListFailed", error: new StoreFull() });
    expect(failed).toEqual({ _tag: "Failed", error: new StoreFull() });
    expect(transition(failed, { _tag: "Retry" })).toEqual(machine.initial);
  });

  it("ignores a late look while the list is loading", () => {
    const loading = machine.initial[0];
    expect(transition(loading, { _tag: "Looked", day: first, sectionTypes: [] })).toEqual([
      { _tag: "Loading", notes: new Map(), changed: new Set([first]) },
    ]);
  });
});

describe("moving between notes", () => {
  const today = day("26-12-2026");
  const days = [day("03-12-2026"), day("31-12-2025"), day("30-12-2026")];

  it("visits days with a note and today, in order, and never the future", () => {
    expect(neighbours(day("03-12-2026"), days, today)).toEqual({
      previous: "31-12-2025",
      next: today,
    });
    expect(neighbours(today, days, today)).toEqual({ previous: "03-12-2026", next: null });
  });

  it("works from a day without a note", () => {
    expect(neighbours(day("01-06-2026"), days, today)).toEqual({
      previous: "31-12-2025",
      next: "03-12-2026",
    });
  });

  it("finds the latest note of a month", () => {
    expect(latestIn(2026, 12, [...days, day("09-12-2026")], today)).toBe("09-12-2026");
    expect(latestIn(2026, 11, days, today)).toBeNull();
  });
});

describe("month grid", () => {
  it("puts the first of the month under its weekday", () => {
    // 1 December 2026 is a Tuesday.
    expect(weeksOf(2026, 12, 1)[0]).toEqual([null, 1, 2, 3, 4, 5, 6].map((d) => d && dayOf(d)));
    expect(weeksOf(2026, 12, 0)[0]).toEqual([null, null, 1, 2, 3, 4, 5].map((d) => d && dayOf(d)));
    expect(weeksOf(2026, 12, 1).flat().filter(Boolean)).toHaveLength(31);
  });

  it("names weekdays in the reader's language, starting where they start", () => {
    expect(weekdays("en-US", 1).map((d) => d.label)).toEqual(
      ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
    );
    expect(weekdays("de-DE", 0)[0]).toEqual({ index: 0, label: "So" });
  });

  it("says in words which day it is and what it holds", () => {
    expect(cellLabel(day("26-12-2026"), true, [])).toBe("Saturday, December 26, 2026, has note");
    expect(cellLabel(day("26-12-2026"), true, ["run", "read"])).toBe(
      "Saturday, December 26, 2026, has note, run, read",
    );
    expect(cellLabel(day("26-12-2026"), false, [])).toBe("Saturday, December 26, 2026");
  });
});

function dayOf(date: number): Day {
  return day(`${String(date).padStart(2, "0")}-12-2026`);
}
