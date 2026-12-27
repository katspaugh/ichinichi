import { StoreFull, Tampered } from "@ichinichi/contracts";
import { parseDay, sectionTypes, type Day } from "@ichinichi/core";
import { describe, expect, it } from "vitest";
import {
  dayCounts,
  isHabitName,
  marksOf,
  MAX_DOTS,
  streakOf,
  withTags,
  type DayTypes,
} from "../../src/features/habits/habits";
import { sectionHue } from "../../src/ui/sections";
import {
  machine,
  type HabitsCommand,
  type HabitsEvent,
  type HabitsState,
} from "../../src/features/habits/machine";

const day = (text: string) => parseDay(text) as Day;
const types = (entries: Record<string, string[]>): DayTypes =>
  new Map(Object.entries(entries).map(([on, list]) => [day(on), list]));
const today = day("06-09-2026");

describe("a streak", () => {
  it("counts the days in a row up to today", () => {
    const days = types({
      "06-09-2026": ["run"],
      "05-09-2026": ["run", "read"],
      "04-09-2026": ["run"],
      "02-09-2026": ["run"],
    });
    expect(streakOf(days, "run", today)).toBe(3);
  });

  it("lasts until the day is over when today is not done yet", () => {
    expect(streakOf(types({ "05-09-2026": ["run"], "04-09-2026": ["run"] }), "run", today)).toBe(2);
  });

  it("is zero when neither today nor yesterday has the habit", () => {
    expect(streakOf(types({ "04-09-2026": ["run"] }), "run", today)).toBe(0);
    expect(streakOf(types({ "06-09-2026": ["dream"] }), "run", today)).toBe(0);
  });

  it("crosses months, years and a change of the clocks", () => {
    const days = types({
      "01-01-2026": ["run"],
      "31-12-2025": ["run"],
      "30-12-2025": ["run"],
      "30-03-2026": ["swim"],
      "29-03-2026": ["swim"],
      "28-03-2026": ["swim"],
    });
    expect(streakOf(days, "run", day("01-01-2026"))).toBe(3);
    expect(streakOf(days, "swim", day("30-03-2026"))).toBe(3);
  });
});

describe("the list of section types", () => {
  it("counts a type once a day, the most frequent first, then by name", () => {
    const days = types({
      "06-09-2026": ["run", "run", "read"],
      "05-09-2026": ["run"],
      "04-09-2026": ["dream"],
    });
    expect(dayCounts(days, [])).toEqual([
      { type: "run", days: 2 },
      { type: "dream", days: 1 },
      { type: "read", days: 1 },
    ]);
  });

  it("keeps a pinned habit that no note has any more", () => {
    expect(dayCounts(types({}), ["yoga"])).toEqual([{ type: "yoga", days: 0 }]);
  });
});

describe("dots", () => {
  const all = ["run", "read", "dream", "yoga", "walk"];

  it("stand for pinned habits of the day, in the order they were pinned", () => {
    expect(marksOf(["read", "run"], all)).toEqual([
      { label: "habit: read", hue: sectionHue("read") },
      { label: "habit: run", hue: sectionHue("run") },
    ]);
    expect(marksOf(["run"], ["dream"])).toEqual([]);
  });

  it("are no more than a day has room for", () => {
    expect(marksOf(all, all)).toHaveLength(MAX_DOTS);
  });
});

describe("colours and names", () => {
  // Computed with `sectionHueSlot` of the current app.
  it("has the same colours as section headers", () => {
    expect(["run", "read", "dream", "yoga", "a"].map(sectionHue)).toEqual([5, 0, 5, 4, 2]);
  });

  it("accepts exactly the names that core finds in notes", () => {
    for (const name of ["run", "book-notes", "a", "Run", "-run", "", "run 2", "run2", 'a" b', "бег"]) {
      const inNote = sectionTypes([`<div data-section-type="${name}">x</div>`]);
      expect([name, isHabitName(name)]).toEqual([name, inNote.includes(name)]);
    }
  });

  it("accepts only names that a section can have", () => {
    expect(["run", "book-notes"].every(isHabitName)).toBe(true);
    expect(["Run", "-run", "", "run 2"].some(isHabitName)).toBe(false);
  });
});

it("adds found tags to the section types of a day, without repeating any", () => {
  const days = types({ "05-09-2026": ["run"], "04-09-2026": ["read"] });
  const tags = types({ "05-09-2026": ["run", "yoga"] });
  expect(withTags(days, tags)).toEqual(types({ "05-09-2026": ["run", "yoga"], "04-09-2026": ["read"] }));
  expect(withTags(days, new Map())).toBe(days);
});

describe("pinning", () => {
  function after(...events: HabitsEvent[]): [HabitsState, HabitsCommand[]] {
    const [initial, first = []] = machine.initial;
    let state = initial;
    const all = [...first];
    for (const event of events) {
      const [next, commands = []] = machine.transition(state, event);
      state = next;
      all.push(...commands);
    }
    return [state, all];
  }
  const read = { _tag: "Read", key: "read" };
  const toggled = (type: string): HabitsEvent => ({ _tag: "Toggled", type });
  const store = (...pinned: string[]) => ({ _tag: "Store", key: "store", pinned });

  it("starts with what is stored", () => {
    expect(after()[1]).toEqual([read]);
    expect(after({ _tag: "Known", pinned: ["run"] })[0].pinned).toEqual(["run"]);
  });

  it("adds a habit at the end, removes it again, and stores both", () => {
    const [state, commands] = after(
      { _tag: "Known", pinned: ["run"] },
      toggled("read"),
      toggled("run"),
    );
    expect(state.pinned).toEqual(["read"]);
    expect(commands).toEqual([read, store("run", "read"), store("read")]);
  });

  it("does not overwrite what is stored when it is changed too early", () => {
    const [waiting, none] = after(toggled("read"));
    expect(waiting.pinned).toEqual([]);
    expect(none).toEqual([read]);
    const [state, commands] = after(toggled("read"), { _tag: "Known", pinned: ["run"] });
    expect(state.pinned).toEqual(["run", "read"]);
    expect(commands.at(-1)).toEqual(store("run", "read"));
  });

  it("ignores names that no section can have", () => {
    expect(after({ _tag: "Known", pinned: ["run", "Run", "run"] })[0].pinned).toEqual(["run"]);
    expect(after({ _tag: "Known", pinned: [] }, toggled("no way"))[1]).toEqual([read]);
  });

  it("says when the list cannot be read, and changes nothing until it can", () => {
    const failed: HabitsEvent = { _tag: "ReadFailed", error: new Tampered() };
    const [state, commands] = after(toggled("run"), failed, toggled("yoga"));
    expect(state).toMatchObject({ _tag: "Failed", error: failed.error });
    expect(commands).toEqual([read]);
    const [again, more] = after(toggled("run"), failed, { _tag: "Retry" }, { _tag: "Known", pinned: ["read"] });
    expect(again).toMatchObject({ _tag: "Ready", pinned: ["read", "run"] });
    expect(more).toEqual([read, read, store("read", "run")]);
  });

  it("replaces a list that cannot be read only when the user asks for it", () => {
    const failed: HabitsEvent = { _tag: "ReadFailed", error: new Tampered() };
    const [state, commands] = after(failed, { _tag: "StartedOver" });
    expect(state).toEqual({ _tag: "Ready", pinned: [], error: null });
    expect(commands).toEqual([read, store()]);
    expect(after({ _tag: "Known", pinned: ["run"] }, { _tag: "StartedOver" })[0].pinned).toEqual(["run"]);
  });

  it("keeps a change that is not stored, says so, and stores it on request", () => {
    const events: HabitsEvent[] = [
      { _tag: "Known", pinned: [] },
      toggled("run"),
      { _tag: "StoreFailed", error: new StoreFull() },
    ];
    expect(after(...events)[0]).toEqual({ _tag: "Ready", pinned: ["run"], error: new StoreFull() });
    const [state, commands] = after(...events, { _tag: "Retry" });
    expect(state).toEqual({ _tag: "Ready", pinned: ["run"], error: null });
    expect(commands).toEqual([read, store("run"), store("run")]);
    expect(after(...events, toggled("read"))[0]).toMatchObject({ error: null });
  });

  it("follows another tab", () => {
    const known = { _tag: "Known", pinned: ["run"] } as const;
    expect(after(known, { _tag: "ChangedElsewhere" })[1]).toEqual([read, read]);
    const [state] = after(known, { _tag: "ChangedElsewhere" }, { _tag: "Known", pinned: ["read"] });
    expect(state.pinned).toEqual(["read"]);
  });
});
