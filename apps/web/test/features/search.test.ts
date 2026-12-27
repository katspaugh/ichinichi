import { StoreFull } from "@ichinichi/contracts";
import { parseDay, type Day } from "@ichinichi/core";
import { describe, expect, it } from "vitest";
import type { SearchNote } from "../../src/features/search/find";
import {
  machine,
  PAGE,
  type SearchCommand,
  type SearchEvent,
  type SearchState,
} from "../../src/features/search/machine";

const day = (text: string) => parseDay(text) as Day;
const note = (on: string, text: string, types: string[] = []): SearchNote => ({
  day: day(on),
  text,
  types,
});
const notes = [
  note("03-01-2026", "tea and scales", ["trumpet"]),
  note("02-01-2026", "tea at home"),
  note("01-01-2026", "tea in the park", ["run"]),
];

const open: SearchEvent = { _tag: "Opened", tag: null };
const listed: SearchEvent = { _tag: "Listed", notes };
const typed = (query: string): SearchEvent => ({ _tag: "Typed", query });

/** The state after these events, and everything that was asked of the world. */
function after(...events: SearchEvent[]): [SearchState, SearchCommand[]] {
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
const panelOf = ([{ panel }]: [SearchState, SearchCommand[]]) => {
  if (!panel) throw new Error("The search is closed");
  return panel;
};
const found = (result: [SearchState, SearchCommand[]]) =>
  panelOf(result).results.map((one) => one.day);
const read = { _tag: "Read", key: "read" };

describe("reading notes", () => {
  it("does not begin before the search is opened for the first time", () => {
    expect(after({ _tag: "Changed", day: day("01-01-2026") }, { _tag: "Woke" })[1]).toEqual([]);
    expect(after(open)[1]).toEqual([read]);
  });

  it("happens once, however often the search is opened", () => {
    expect(after(open, listed, { _tag: "Closed" }, open)[1]).toEqual([read]);
    expect(after(open, { _tag: "Closed" }, open)[1]).toEqual([read]);
  });

  it("answers what was typed meanwhile", () => {
    expect(found(after(open, typed("park"), listed))).toEqual(["01-01-2026"]);
  });

  it("can fail, and be tried again", () => {
    const error = new StoreFull();
    const failed = after(open, typed("park"), { _tag: "ListFailed", error });
    expect(failed[0].notes).toEqual({ _tag: "Failed", error });
    const again = after(open, typed("park"), { _tag: "ListFailed", error }, { _tag: "Retry" });
    expect(again[0].notes._tag).toBe("Reading");
    expect(again[1]).toEqual([read, read]);
    expect(after(open, { _tag: "ListFailed", error }, { _tag: "Closed" }, open)[1]).toHaveLength(2);
  });

  it("looks again at notes that changed while it ran", () => {
    const changed = day("02-01-2026");
    expect(after(open, { _tag: "Changed", day: changed }, listed)[1]).toEqual([
      read,
      { _tag: "Look", key: "look:02-01-2026", day: changed },
    ]);
  });

  it("is repeated after the page slept, but only when somebody searches", () => {
    const slept = after(open, listed, { _tag: "Closed" }, { _tag: "Woke" });
    expect(slept[1]).toEqual([read]);
    expect(after(open, listed, { _tag: "Closed" }, { _tag: "Woke" }, open)[1]).toEqual([read, read]);
    expect(after(open, listed, { _tag: "Woke" })[1]).toEqual([read, read]);
  });

  it("keeps showing what was found while it is repeated, also when that fails", () => {
    const again = [open, listed, typed("park"), { _tag: "Woke" }] as const;
    expect(found(after(...again))).toEqual(["01-01-2026"]);
    const failed = after(...again, { _tag: "ListFailed", error: new StoreFull() });
    expect(failed[0].notes._tag).toBe("Ready");
    expect(found(failed)).toEqual(["01-01-2026"]);
  });
});

describe("the panel", () => {
  it("starts empty every time", () => {
    expect(panelOf(after(open, listed, typed("tea"), { _tag: "Closed" }, open))).toMatchObject({
      query: "",
      results: [],
    });
  });

  it("is not emptied by the shortcut while it is open", () => {
    expect(panelOf(after(open, listed, typed("tea"), open)).query).toBe("tea");
  });

  it("starts anew with another tag", () => {
    const events = [open, listed, typed("tea"), { _tag: "Opened", tag: "run" }] as const;
    expect(panelOf(after(...events))).toMatchObject({ tag: "run", query: "" });
    expect(found(after(...events))).toEqual(["01-01-2026"]);
  });

  it("ignores typing that arrives after it was closed", () => {
    expect(after(open, listed, { _tag: "Closed" }, typed("tea"))[0].panel).toBeNull();
  });
});

describe("the selected result", () => {
  const search = [open, listed, typed("tea")] as const;
  const down: SearchEvent = { _tag: "Moved", step: 1 };
  const up: SearchEvent = { _tag: "Moved", step: -1 };

  it("is the first one, and moves within the list", () => {
    expect(panelOf(after(...search)).selected).toBe(0);
    expect(panelOf(after(...search, up)).selected).toBe(0);
    expect(panelOf(after(...search, down)).selected).toBe(1);
    expect(panelOf(after(...search, down, down, down, down)).selected).toBe(2);
  });

  it("is the first one again after typing", () => {
    expect(panelOf(after(...search, down, typed("te"))).selected).toBe(0);
  });

  it("is opened, which closes the search", () => {
    const [state, commands] = after(...search, down, { _tag: "Chosen" });
    expect(state.panel).toBeNull();
    expect(commands.at(-1)).toEqual({ _tag: "Go", day: day("02-01-2026") });
  });

  it("can be another one that was clicked", () => {
    const clicked = after(...search, { _tag: "Chosen", day: day("01-01-2026") });
    expect(clicked[1].at(-1)).toEqual({ _tag: "Go", day: day("01-01-2026") });
  });

  it("does nothing when nothing was found", () => {
    const [state, commands] = after(open, listed, typed("xyz"), down, { _tag: "Chosen" });
    expect(state.panel?.selected).toBe(0);
    expect(commands).toEqual([read]);
  });
});

describe("long lists", () => {
  const many = Array.from({ length: 200 }, (_, i) =>
    note(`01-01-${String(1900 + i)}`, "tea"),
  );
  const search = [open, { _tag: "Listed", notes: many }, typed("tea")] as const;

  it("count every match but draw a part of them", () => {
    expect(panelOf(after(...search)).results).toHaveLength(200);
    expect(panelOf(after(...search)).shown).toBe(PAGE);
    expect(panelOf(after(...search, { _tag: "EndSeen" })).shown).toBe(2 * PAGE);
    expect(panelOf(after(...search, { _tag: "EndSeen" }, typed("te"))).shown).toBe(PAGE);
  });

  it("grow when the selection reaches what is drawn", () => {
    const moves = Array.from({ length: PAGE }, (): SearchEvent => ({ _tag: "Moved", step: 1 }));
    const panel = panelOf(after(...search, ...moves));
    expect(panel.selected).toBe(PAGE);
    expect(panel.shown).toBeGreaterThan(PAGE);
  });
});

describe("a note that changes while results are shown", () => {
  const search = [open, listed, typed("tea")] as const;
  const looked = (on: string, seen: SearchNote | null): SearchEvent => ({
    _tag: "Looked",
    day: day(on),
    note: seen,
  });

  it("is read again, and appears or disappears at once", () => {
    const changed = { _tag: "Changed", day: day("02-01-2026") } as const;
    expect(after(...search, changed)[1].at(-1)).toMatchObject({ _tag: "Look", day: changed.day });
    expect(found(after(...search, looked("02-01-2026", null)))).toEqual(["03-01-2026", "01-01-2026"]);
    expect(found(after(...search, looked("04-01-2026", note("04-01-2026", "more tea"))))).toEqual([
      "04-01-2026",
      "03-01-2026",
      "02-01-2026",
      "01-01-2026",
    ]);
  });

  it("does not move the selection to another note", () => {
    const events = [
      ...search,
      { _tag: "Moved", step: 1 },
      looked("04-01-2026", note("04-01-2026", "more tea")),
    ] as const;
    const panel = panelOf(after(...events));
    expect(panel.results[panel.selected].day).toBe("02-01-2026");
    const gone = panelOf(after(...search, { _tag: "Moved", step: 1 }, looked("02-01-2026", null)));
    expect(gone.results[gone.selected].day).toBe("01-01-2026");
  });

  it("counts when tags are found for it", () => {
    const events = [open, listed, { _tag: "Opened", tag: "trumpet" }] as const;
    expect(found(after(...events))).toEqual(["03-01-2026"]);
    const tags = new Map([[day("02-01-2026"), ["trumpet"]]]);
    expect(found(after(...events, { _tag: "Tagged", tags }))).toEqual(["03-01-2026", "02-01-2026"]);
    expect(found(after({ _tag: "Tagged", tags }, ...events))).toEqual(["03-01-2026", "02-01-2026"]);
  });
});

describe("notes that may be out of date", () => {
  const error = new StoreFull();
  const opened: SearchEvent = { _tag: "Opened", tag: null };
  const listed: SearchEvent = {
    _tag: "Listed",
    notes: [{ day: day("01-01-2026"), text: "park", types: [] }],
  };
  const commandsOf = (...events: SearchEvent[]) =>
    after(...events)[1].slice(after(...events.slice(0, -1))[1].length);
  const read = { _tag: "Read", key: "read" };
  const lookFailed: SearchEvent = { _tag: "LookFailed", day: day("01-01-2026"), error };

  it("are read again when a changed day could not be read", () => {
    const [state] = after(opened, listed, lookFailed);
    expect(state.notes).toMatchObject({ _tag: "Ready", isStale: true, error });
    expect(commandsOf(opened, listed, lookFailed, { _tag: "Retry" })).toEqual([read]);
    expect(commandsOf(opened, listed, lookFailed, { _tag: "Closed" }, opened)).toEqual([read]);
  });

  it("stay marked when reading them again fails, and are still searched", () => {
    const events: SearchEvent[] = [
      opened,
      listed,
      { _tag: "Typed", query: "park" },
      { _tag: "Woke" },
      { _tag: "ListFailed", error },
    ];
    const [state] = after(...events);
    expect(state.notes).toMatchObject({ _tag: "Ready", isStale: true, error });
    expect(state.panel?.results).toHaveLength(1);
    expect(commandsOf(...events, { _tag: "Retry" })).toEqual([read]);
    const [healed] = after(...events, { _tag: "Retry" }, listed);
    expect(healed.notes).toMatchObject({ _tag: "Ready", isStale: false, error: null });
  });

  it("are read from the start when the page wakes up during reading", () => {
    expect(commandsOf(opened, { _tag: "Woke" })).toEqual([read]);
    const [state] = after(opened, { _tag: "Woke" }, listed);
    expect(state.notes).toMatchObject({ _tag: "Ready", isStale: false });
  });

  it("are read again the next time when the journal had trouble, but not in a circle", () => {
    const missed: SearchEvent = { _tag: "Missed" };
    expect(commandsOf(opened, listed, missed)).toEqual([]);
    expect(commandsOf(opened, missed)).toEqual([]);
    expect(commandsOf(opened, listed, missed, { _tag: "Closed" }, opened)).toEqual([read]);
  });

  it("include a day that failed while the others were read", () => {
    expect(commandsOf(opened, lookFailed, listed)).toEqual([
      { _tag: "Look", key: "look:01-01-2026", day: day("01-01-2026") },
    ]);
  });
});
