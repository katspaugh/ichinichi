import { parseDay, type Day } from "@ichinichi/core";
import { describe, expect, it } from "vitest";
import {
  machine,
  tagsOf,
  type AutoTagsCommand,
  type AutoTagsEvent,
  type AutoTagsState,
  type Entry,
} from "../../src/features/autotags/machine";

const day = (text: string) => parseDay(text) as Day;
const [first, second] = [day("01-09-2026"), day("02-09-2026")];
const entry = (on: Day, text: string, types: string[] = []): Entry => ({
  day: on,
  text,
  hash: `#${text}`,
  types,
});

function after(isOn: boolean, ...events: AutoTagsEvent[]): [AutoTagsState, AutoTagsCommand[]] {
  const [initial, commands = []] = machine(2026, isOn).initial;
  let state = initial;
  const all = [...commands];
  for (const event of events) {
    const [next, more = []] = machine(2026, isOn).transition(state, event);
    state = next;
    all.push(...more);
  }
  return [state, all];
}
/** Only the commands that the last event led to. */
const last = (...events: AutoTagsEvent[]) =>
  after(true, ...events)[1].slice(after(true, ...events.slice(0, -1))[1].length);

const load = { _tag: "Load", key: "load", year: 2026 };
const loaded = (...entries: Entry[]): AutoTagsEvent => ({
  _tag: "Loaded",
  year: 2026,
  entries,
  results: [],
});
const classify = (one: Entry, custom: string[] = []) => ({
  _tag: "Classify",
  key: "classify",
  entry: one,
  custom,
});
const tagged = (one: Entry, tags: string[], custom: string[] = []): AutoTagsEvent => ({
  _tag: "Tagged",
  result: { day: one.day, hash: one.hash, custom, tags },
});
const tea = entry(first, "tea");
const ran = entry(second, "ran");

describe("consent", () => {
  it("is needed before anything is read or loaded", () => {
    const [state, commands] = after(
      false,
      { _tag: "YearSeen", year: 2025 },
      { _tag: "Changed", day: first },
      { _tag: "Woke" },
      { _tag: "Retry" },
      loaded(tea),
    );
    expect(state._tag).toBe("Off");
    expect(commands).toEqual([]);
  });

  it("is remembered, and starts with the year in view", () => {
    const [state, commands] = after(false, { _tag: "YearSeen", year: 2025 }, { _tag: "Enabled" });
    expect(state).toMatchObject({ _tag: "On", year: 2025 });
    expect(commands).toEqual([{ _tag: "Remember", isOn: true }, { ...load, year: 2025 }]);
    expect(after(true)[1]).toEqual([load]);
  });

  it("can be taken back, which stops the model and forgets the tags", () => {
    const events = [loaded(tea), tagged(tea, ["run"]), { _tag: "Disabled" }] as const;
    expect(after(true, ...events)[0]).toEqual({ _tag: "Off", year: 2026 });
    expect(last(...events)).toEqual([
      { _tag: "Remember", isOn: false },
      { _tag: "Stop", key: "classify" },
    ]);
    expect(tagsOf(after(true, ...events)[0]).size).toBe(0);
  });
});

describe("classifying", () => {
  it("takes one entry at a time, the newest first, and saves each result", () => {
    expect(last(loaded(tea, ran))).toEqual([classify(ran)]);
    expect(last(loaded(tea, ran), tagged(ran, ["run"]))).toEqual([
      { _tag: "Save", key: "save:2026", year: 2026, results: [{ day: second, hash: "#ran", custom: [], tags: ["run"] }] },
      classify(tea),
    ]);
    const [state] = after(true, loaded(tea, ran), tagged(ran, ["run"]), tagged(tea, []));
    expect(tagsOf(state)).toEqual(new Map([[second, ["run"]]]));
    expect(state).toMatchObject({ running: null });
  });

  it("does not ask the model about results that are stored, or about empty notes", () => {
    const [state, commands] = after(true, {
      _tag: "Loaded",
      year: 2026,
      entries: [tea, entry(second, "")],
      results: [{ day: first, hash: "#tea", custom: [], tags: ["reading"] }],
    });
    expect(commands).toEqual([load]);
    expect(tagsOf(state)).toEqual(new Map([[first, ["reading"]]]));
  });

  it("asks about the user's own section types too, and again when they change", () => {
    const own = entry(second, "+pottery", ["pottery", "run"]);
    expect(last(loaded(tea, own))).toEqual([classify(own, ["pottery"])]);
    const stale: AutoTagsEvent = {
      _tag: "Loaded",
      year: 2026,
      entries: [tea, own],
      results: [{ day: second, hash: own.hash, custom: [], tags: ["run"] }],
    };
    expect(last(stale)).toEqual([classify(own, ["pottery"])]);
    expect(tagsOf(after(true, stale)[0]).size).toBe(0);
  });

  it("drops a result for text that was edited meanwhile", () => {
    const edited = entry(second, "ran twice");
    const events = [
      loaded(ran),
      { _tag: "Looked", day: second, entry: edited },
      tagged(ran, ["run"]),
    ] as const;
    expect(tagsOf(after(true, ...events)[0]).size).toBe(0);
    expect(last(...events)).toEqual([classify(edited)]);
  });

  it("looks at a changed day of this year only", () => {
    expect(last(loaded(), { _tag: "Changed", day: first })).toEqual([
      { _tag: "Look", key: `look:${first}`, day: first },
    ]);
    expect(last(loaded(), { _tag: "Changed", day: day("01-01-2025") })).toEqual([]);
    const [state, commands] = after(true, { _tag: "Changed", day: first }, loaded());
    expect(state).toMatchObject({ isLoaded: true });
    expect(commands.at(-1)).toEqual({ _tag: "Look", key: `look:${first}`, day: first });
  });

  it("forgets the result of a deleted note, on the device too", () => {
    const events = [loaded(ran), tagged(ran, ["run"]), { _tag: "Looked", day: second, entry: null }] as const;
    expect(last(...events)).toEqual([{ _tag: "Save", key: "save:2026", year: 2026, results: [] }]);
  });
});

describe("another year", () => {
  it("is loaded instead, and results of the year before are ignored", () => {
    const seen: AutoTagsEvent = { _tag: "YearSeen", year: 2025 };
    const old = entry(day("01-01-2025"), "old");
    const oldYear: AutoTagsEvent = { _tag: "Loaded", year: 2025, entries: [old], results: [] };
    expect(last(loaded(ran), seen)).toEqual([{ ...load, year: 2025 }]);
    expect(last(loaded(ran), seen, loaded(tea))).toEqual([]);
    // The model is still busy with the last entry of 2026.
    expect(last(loaded(ran), seen, oldYear)).toEqual([]);
    expect(last(loaded(ran), seen, oldYear, tagged(ran, ["run"]))).toEqual([classify(old)]);
    expect(last(loaded(ran), { _tag: "YearSeen", year: 2026 })).toEqual([]);
  });
});

describe("trouble", () => {
  const failed: AutoTagsEvent = { _tag: "ModelFailed", message: "No connection." };
  const paused: AutoTagsEvent = { _tag: "Paused", message: "No space." };
  const retry: AutoTagsEvent = { _tag: "Retry" };
  const save = (one: Entry, ...tags: string[]) => ({
    _tag: "Save",
    key: "save:2026",
    year: 2026,
    results: [{ day: one.day, hash: one.hash, custom: [], tags }],
  });

  it("pauses when the model fails, and keeps what was found", () => {
    const [state, commands] = after(true, loaded(tea, ran), tagged(ran, ["run"]), failed);
    expect(state).toMatchObject({ problem: "No connection.", running: null });
    expect(tagsOf(state).size).toBe(1);
    expect(commands.at(-1)).toEqual(classify(tea));
    expect(last(loaded(tea), failed, { _tag: "Looked", day: second, entry: ran })).toEqual([]);
  });

  it("reads everything again on request, then goes on", () => {
    expect(last(loaded(tea), failed, retry)).toEqual([load]);
    expect(last(loaded(tea), failed, retry, loaded(tea))).toEqual([classify(tea)]);
    expect(last(paused, retry)).toEqual([load]);
    expect(last(loaded(tea), retry)).toEqual([]);
  });

  it("stores what is not on the device yet as soon as that was read", () => {
    const events = [loaded(ran), tagged(ran, ["run"]), paused, retry] as const;
    expect(last(...events, loaded(ran))).toEqual([save(ran, "run")]);
    const isStored: AutoTagsEvent = {
      _tag: "Loaded",
      year: 2026,
      entries: [ran],
      results: [{ day: second, hash: ran.hash, custom: [], tags: ["run"] }],
    };
    expect(last(...events, isStored)).toEqual([]);
  });

  it("removes the result of a deleted note from the device, also if that failed before", () => {
    const old = { day: second, hash: ran.hash, custom: [], tags: ["run"] };
    const stale: AutoTagsEvent = { _tag: "Loaded", year: 2026, entries: [], results: [old] };
    const empty = { _tag: "Save", key: "save:2026", year: 2026, results: [] };
    const gone: AutoTagsEvent = { _tag: "Looked", day: second, entry: null };
    const events = [loaded(ran), tagged(ran, ["run"]), gone, paused, retry] as const;
    expect(last(...events, stale)).toEqual([empty]);
    // After a restart.
    expect(last(stale)).toEqual([empty]);
  });

  it("stays paused in another year, where stored results still count", () => {
    const old = entry(day("01-01-2025"), "old");
    const more = entry(day("02-01-2025"), "more");
    const seen: AutoTagsEvent = { _tag: "YearSeen", year: 2025 };
    const oldYear: AutoTagsEvent = {
      _tag: "Loaded",
      year: 2025,
      entries: [old, more],
      results: [{ day: old.day, hash: old.hash, custom: [], tags: ["run"] }],
    };
    const [state] = after(true, loaded(tea), failed, seen, oldYear);
    expect(state).toMatchObject({ year: 2025, problem: "No connection.", running: null });
    expect(tagsOf(state).size).toBe(1);
    expect(last(loaded(tea), failed, seen, oldYear)).toEqual([]);
    expect(last(loaded(tea), failed, seen, oldYear, retry, oldYear)).toEqual([classify(more)]);
  });

  it("lets the model finish its text when only a note or the storage is the problem", () => {
    const [state] = after(true, loaded(tea, ran), paused);
    expect(state).toMatchObject({ problem: "No space.", running: ran });
    expect(last(loaded(tea, ran), paused, tagged(ran, ["run"]))).toEqual([save(ran, "run")]);
    expect(last(loaded(tea, ran), paused, retry, loaded(tea, ran))).toEqual([]);
  });

  it("shows what the model is doing", () => {
    const [state] = after(true, loaded(tea), { _tag: "Progress", message: "Downloading: 5%" });
    expect(state).toMatchObject({ message: "Downloading: 5%" });
  });
});

describe("waking up", () => {
  const woke: AutoTagsEvent = { _tag: "Woke" };

  it("reads the notes again, and keeps the tags meanwhile", () => {
    expect(last(loaded(tea), woke)).toEqual([load]);
    const [state] = after(true, loaded(tea), tagged(tea, ["reading"]), woke);
    expect(tagsOf(state).size).toBe(1);
  });

  it("does not let the list that is read replace a change that came meanwhile", () => {
    const edited = entry(first, "tea and a run");
    const events = [loaded(tea), woke, { _tag: "Looked", day: first, entry: edited }] as const;
    expect(last(...events)).toEqual([]);
    expect(last(...events, loaded(tea))).toContainEqual({
      _tag: "Look",
      key: `look:${first}`,
      day: first,
    });
  });
});
