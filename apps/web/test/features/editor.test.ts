import { StoreFull, UnknownKey, type KeyId } from "@ichinichi/contracts";
import { NewerFormat, parseDay, type Day, type Note } from "@ichinichi/core";
import { describe, expect, it } from "vitest";
import {
  isUnsaved,
  machine as machineFor,
  modeOf,
  type EditorCommand,
  type EditorEvent,
  type EditorState,
} from "../../src/features/editor/machine";

const day = (text: string) => parseDay(text) as Day;
const today = day("26-12-2026");
const tomorrow = day("27-12-2026");
const weather = { icon: "sun", temperatureHigh: 9, temperatureLow: 1, unit: "C", city: "X" } as const;
const note = (blocks: string[], count: number, writer = "a"): Note => ({
  day: today,
  version: { [writer]: count },
  blocks,
  weather: null,
  updatedAt: "",
});
const p = (text: string) => `<div>${text}</div>`;
const rule = `<hr data-timestamp="2026-12-26T07:06:00.000Z" data-label="8:06 AM" contenteditable="false">`;
const later = rule.replace("07:06", "09:00");

/** Drives a machine by hand and collects its commands. */
function run(on: Day = today, now: Day = today) {
  const machine = machineFor(on, now);
  let state: EditorState = machine.initial[0];
  let seq = 0;
  let commands: ReadonlyArray<EditorCommand> = machine.initial[1] ?? [];
  const send = (event: EditorEvent) => {
    [state, commands = []] = machine.transition(state, event);
    return commands;
  };
  const open = () => {
    if (state._tag !== "Open") throw new Error(`Not open: ${state._tag}`);
    return state;
  };
  return {
    send,
    open,
    state: () => state,
    commands: () => commands,
    load: (stored: Note | null) => send({ _tag: "Read", note: stored, epoch: 0 }),
    type: (before: string[], after: string[]) =>
      send({ _tag: "Edited", region: { _tag: "Note" }, before, after, seq: ++seq }),
    write: (before: string[], after: string[], at = rule) =>
      send({ _tag: "Edited", region: { _tag: "Composer", rule: at }, before, after, seq: ++seq }),
  };
}
const saves = (commands: ReadonlyArray<EditorCommand>) =>
  commands.filter((command) => command._tag === "Save");

describe("opening a day", () => {
  it("reads it, then shows it", () => {
    const e = run();
    expect(e.commands()).toEqual([{ _tag: "Read", key: "read", epoch: 0 }]);
    e.load(note([p("hi")], 1));
    expect(e.open().text).toEqual([p("hi")]);
  });

  it("does not let an unreadable note be overwritten, and reads it again when it changes", () => {
    const e = run();
    e.send({ _tag: "ReadFailed", error: new UnknownKey({ keyId: "k" as KeyId }) });
    expect(e.state()._tag).toBe("Unreadable");
    expect(e.type([], [p("over")])).toEqual([]);
    expect(e.send({ _tag: "Changed" })).toEqual([{ _tag: "Read", key: "read", epoch: 0 }]);
    e.load(note([p("hi")], 1));
    expect(e.open().text).toEqual([p("hi")]);
  });

  it("can be asked to read again", () => {
    const e = run();
    e.send({ _tag: "ReadFailed", error: new StoreFull() });
    expect(e.send({ _tag: "Retry" })).toHaveLength(1);
    expect(e.state()._tag).toBe("Loading");
  });
});

describe("saving", () => {
  it("starts with the first edit and is never cancelled", () => {
    const e = run();
    e.load(null);
    const [save] = saves(e.type([], [p("a")]));
    expect(save).toEqual({ _tag: "Save", blocks: [p("a")], base: null });
    expect(save.key).toBeUndefined();
  });

  it("runs one at a time, and the next takes everything typed meanwhile", () => {
    const e = run();
    e.load(null);
    e.type([], [p("a")]);
    expect(saves(e.type([p("a")], [p("ab")]))).toEqual([]);
    expect(saves(e.type([p("ab")], [p("abc")]))).toEqual([]);
    const stored = note([p("a")], 1);
    expect(saves(e.send({ _tag: "Saved", note: stored }))).toEqual([
      { _tag: "Save", blocks: [p("abc")], base: stored },
    ]);
    expect(saves(e.send({ _tag: "Saved", note: note([p("abc")], 2) }))).toEqual([]);
    expect(e.open().save).toEqual({ _tag: "Idle" });
  });

  it("does not save when nothing changed", () => {
    const e = run();
    e.load(note([p("a")], 1));
    expect(saves(e.type([p("a")], [p("a")]))).toEqual([]);
  });

  it("does not store a blank page", () => {
    const e = run();
    e.load(null);
    expect(saves(e.type([], ["<div><br></div>"]))).toEqual([]);
  });

  it("keeps what was merged in while saving, and what was typed since", () => {
    const e = run();
    e.load(note([p("a")], 1));
    e.type([p("a")], [p("a"), p("b")]);
    e.type([p("a"), p("b")], [p("a"), p("bc")]);
    e.send({ _tag: "Saved", note: note([p("0"), p("a"), p("b")], 3) });
    expect(e.open().text).toEqual([p("0"), p("a"), p("bc")]);
    expect(e.open().save).toMatchObject({ _tag: "Saving" });
  });

  it("keeps an emptied page as it is on screen after the note is deleted", () => {
    const e = run();
    e.load(note([rule, p("a")], 1));
    e.type([rule, p("a")], [rule, "<div><br></div>"]);
    e.send({ _tag: "Saved", note: note([], 2) });
    expect(e.open().text).toEqual([rule, "<div><br></div>"]);
    expect(e.open().save).toEqual({ _tag: "Idle" });
  });

  it("ignores a second answer to one save", () => {
    const e = run();
    e.load(null);
    e.type([], [p("a")]);
    e.send({ _tag: "Saved", note: note([p("a")], 1) });
    const before = e.state();
    e.send({ _tag: "Saved", note: note([p("old")], 1) });
    expect(e.state()).toBe(before);
  });
});

describe("a save that fails", () => {
  const failed = () => {
    const e = run();
    e.load(null);
    e.type([], [p("a")]);
    const commands = e.send({ _tag: "SaveFailed", error: new StoreFull() });
    return { e, commands };
  };

  it("keeps the text and tries again, waiting longer each time", () => {
    const { e, commands } = failed();
    expect(e.open()).toMatchObject({ text: [p("a")], save: { _tag: "Failed", attempts: 1 } });
    expect(commands).toContainEqual({ _tag: "RetryLater", key: "retry", seconds: 2 });
    expect(saves(e.send({ _tag: "RetryDue" }))).toHaveLength(1);
    expect(e.send({ _tag: "SaveFailed", error: new StoreFull() })).toContainEqual({
      _tag: "RetryLater",
      key: "retry",
      seconds: 4,
    });
  });

  it("is told to the user on every screen, until the text is stored or taken back", () => {
    const { e, commands } = failed();
    expect(commands).toContainEqual({ _tag: "TellSave", error: new StoreFull() });
    e.send({ _tag: "RetryDue" });
    expect(e.send({ _tag: "Saved", note: note([p("a")], 1) })).toContainEqual({
      _tag: "TellSave",
      error: null,
    });
    const undone = failed().e;
    expect(undone.type([p("a")], [])).toContainEqual({ _tag: "TellSave", error: null });
  });

  it("tries again with the next edit", () => {
    const { e } = failed();
    expect(saves(e.type([p("a")], [p("ab")]))).toEqual([
      { _tag: "Save", blocks: [p("ab")], base: null },
    ]);
  });

  it("does not repeat by itself what cannot work, but lets the user try", () => {
    const e = run();
    e.load(null);
    e.type([], [p("a")]);
    expect(e.send({ _tag: "SaveFailed", error: new NewerFormat() })).toEqual([
      { _tag: "TellSave", error: new NewerFormat() },
    ]);
    expect(saves(e.send({ _tag: "Retry" }))).toHaveLength(1);
  });

  it("ignores a retry that comes too late", () => {
    const { e } = failed();
    e.send({ _tag: "RetryDue" });
    e.send({ _tag: "Saved", note: note([p("a")], 1) });
    expect(e.send({ _tag: "RetryDue" })).toEqual([]);
  });

  it("counts from the start again after a success", () => {
    const { e } = failed();
    e.send({ _tag: "RetryDue" });
    e.send({ _tag: "Saved", note: note([p("a")], 1) });
    e.type([p("a")], [p("b")]);
    e.send({ _tag: "SaveFailed", error: new StoreFull() });
    expect(e.open().save).toMatchObject({ attempts: 1 });
  });
});

describe("being asked to store everything", () => {
  const answer = () => undefined;
  const storeNow = { _tag: "StoreNow", answer } as const;

  it("answers after everything that was sent before, in every state", () => {
    const e = run();
    expect(e.send(storeNow)).toEqual([{ _tag: "Answer", answer }]);
    e.load(null);
    expect(e.send(storeNow)).toEqual([{ _tag: "Answer", answer }]);
  });

  it("tries a failed save again at once", () => {
    const e = run();
    e.load(null);
    e.type([], [p("a")]);
    e.send({ _tag: "SaveFailed", error: new NewerFormat() });
    expect(e.send(storeNow)).toEqual([
      { _tag: "Save", blocks: [p("a")], base: null },
      { _tag: "Answer", answer },
    ]);
  });
});

describe("a change from elsewhere", () => {
  it("is shown when nothing is unsaved", () => {
    const e = run();
    e.load(note([p("a")], 1));
    expect(e.send({ _tag: "Changed" })).toEqual([{ _tag: "Read", key: "read", epoch: 0 }]);
    expect(saves(e.send({ _tag: "Read", note: note([p("b")], 2), epoch: 0 }))).toEqual([]);
    expect(e.open().text).toEqual([p("b")]);
  });

  it("takes over a restored note as it is, without the empty line of a cleared page", () => {
    const e = run();
    e.load(note([p("a"), p("b")], 1));
    e.type([p("a"), p("b")], [p("<br>")]);
    e.send({ _tag: "Saved", note: note([], 2) });
    const commands = e.send({ _tag: "Read", note: note([p("a"), p("b")], 3), epoch: 1 });
    expect(commands).toEqual([]);
    expect(e.open().text).toEqual([p("a"), p("b")]);
    expect(isUnsaved(e.state())).toBe(false);
  });

  it("is merged into unsaved text", () => {
    const e = run();
    e.load(note([p("a")], 1));
    e.type([p("a")], [p("a"), p("mine")]);
    e.send({ _tag: "SaveFailed", error: new StoreFull() });
    e.send({ _tag: "Read", note: note([p("theirs"), p("a")], 2), epoch: 0 });
    expect(e.open().text).toEqual([p("theirs"), p("a"), p("mine")]);
  });

  it("waits for a running save, then is read", () => {
    const e = run();
    e.load(note([p("a")], 1));
    e.type([p("a")], [p("b")]);
    expect(e.send({ _tag: "Changed" })).toEqual([]);
    expect(e.send({ _tag: "Saved", note: note([p("b")], 2) })).toEqual([
      { _tag: "Read", key: "read", epoch: 1 },
    ]);
  });

  it("reads again when the answer is older than the last save", () => {
    const e = run();
    e.load(null);
    e.send({ _tag: "Changed" });
    e.type([], [p("a")]);
    e.send({ _tag: "Saved", note: note([p("a")], 1) });
    // The read began when there was no note yet.
    expect(e.send({ _tag: "Read", note: null, epoch: 0 })).toEqual([
      { _tag: "Read", key: "read", epoch: 1 },
    ]);
    expect(e.open().text).toEqual([p("a")]);
  });

  it("changes nothing when it is already known", () => {
    const e = run();
    e.load(note([p("b")], 2));
    const before = e.state();
    e.send({ _tag: "Read", note: note([p("a")], 1), epoch: 0 });
    expect(e.state()).toBe(before);
  });

  it("clears the page when the note was deleted, but keeps unsaved text", () => {
    const e = run();
    e.load(note([p("a")], 1));
    e.send({ _tag: "Read", note: null, epoch: 0 });
    expect(e.open().text).toEqual([]);

    const dirty = run();
    dirty.load(note([p("a")], 1));
    dirty.type([p("a")], [p("a"), p("mine")]);
    dirty.send({ _tag: "SaveFailed", error: new StoreFull() });
    dirty.send({ _tag: "Read", note: null, epoch: 0 });
    // The whole entry comes back, so that the new text keeps its place.
    expect(dirty.open().text).toEqual([p("a"), p("mine")]);
  });

  it("stays on screen when reading it again fails", () => {
    const e = run();
    e.load(note([p("a")], 1));
    const before = e.state();
    e.send({ _tag: "ReadFailed", error: new StoreFull() });
    expect(e.state()).toBe(before);
  });

  it("keeps an entry whole when it is removed elsewhere while it is being changed", () => {
    const e = run();
    e.load(note([rule, p("a"), later, p("b")], 1));
    const region = { _tag: "Entry", id: `${later}#0` } as const;
    e.send({ _tag: "Edited", region, before: [p("b")], after: [p("bx")], seq: 1 });
    e.send({ _tag: "Saved", note: note([rule, p("a"), later, p("bx")], 3) });
    e.send({ _tag: "Edited", region, before: [p("bx")], after: [p("bxy")], seq: 2 });
    e.send({ _tag: "SaveFailed", error: new StoreFull() });
    e.send({ _tag: "Read", note: note([rule, p("a")], 4), epoch: 1 });
    e.send({ _tag: "Edited", region, before: [p("bxy")], after: [p("bxyz")], seq: 3 });
    expect(e.open().text).toEqual([rule, p("a"), later, p("bxyz")]);
  });

  it("does not undo a keystroke that was made before it reached the screen", () => {
    const e = run();
    e.load(note([p("a"), p("b")], 1));
    e.send({ _tag: "Read", note: note([p("a!"), p("b")], 2), epoch: 0 });
    e.type([p("a"), p("b")], [p("a"), p("bc")]);
    expect(e.open().text).toEqual([p("a!"), p("bc")]);
  });

  it("says so when a late keystroke and the change meet in one paragraph", () => {
    const e = run();
    e.load(note([p("a")], 1));
    e.send({ _tag: "Read", note: note([p("theirs")], 2), epoch: 0 });
    expect(e.type([p("a")], [p("mine")])).toContainEqual({ _tag: "TellKeptBoth" });
    expect(e.open().text).toHaveLength(2);
  });

  it("tells the screen which keystrokes it has seen", () => {
    const e = run();
    e.load(null);
    e.type([], [p("a")]);
    e.type([p("a")], [p("ab")]);
    expect(e.open().seen).toBe(2);
  });
});

describe("the box for a new entry", () => {
  it("adds an entry with the time of its first keystroke", () => {
    const e = run();
    e.load(note([later, p("first")], 1));
    e.write([], [p("h")]);
    e.write([p("h")], [p("hi")], later);
    expect(e.open().text).toEqual([later, p("first"), rule, p("hi")]);
    expect(e.open().composer).toBe(`${rule}#0`);
  });

  it("adds nothing for blank text", () => {
    const e = run();
    e.load(null);
    expect(e.write([], ["<div><br></div>"])).toEqual([]);
    expect(e.open()).toMatchObject({ text: [], composer: null });
  });

  it("takes the entry back when its text is deleted", () => {
    const e = run();
    e.load(null);
    e.write([], [p("h")]);
    e.write([p("h")], ["<div><br></div>"]);
    expect(e.open()).toMatchObject({ text: [], composer: null });
  });

  it("finishes the entry, which then stands with the others", () => {
    const e = run();
    e.load(null);
    e.write([], [p("h")]);
    e.send({ _tag: "EntryFinished" });
    expect(e.open()).toMatchObject({ text: [rule, p("h")], composer: null, finished: `${rule}#0` });
  });

  it("finishes by itself after ten minutes without typing", () => {
    const e = run();
    e.load(null);
    expect(e.write([], [p("h")])).toContainEqual({
      _tag: "FinishLater",
      key: "finish",
      seconds: 600,
    });
  });

  it("adds a keystroke that comes just after finishing to the finished entry", () => {
    const e = run();
    e.load(null);
    e.write([], [p("h")]);
    e.send({ _tag: "EntryFinished" });
    e.write([p("h")], [p("hi")], later);
    expect(e.open().text).toEqual([rule, p("hi")]);
    expect(e.open().composer).toBeNull();
  });
});

describe("editing entries", () => {
  const opened = () => {
    const e = run();
    e.load(note([rule, p("a"), later, p("b")], 1));
    return e;
  };

  it("changes only that entry", () => {
    const e = opened();
    e.send({
      _tag: "Edited",
      region: { _tag: "Entry", id: `${rule}#0` },
      before: [p("a")],
      after: [p("ax")],
      seq: 1,
    });
    expect(e.open().text).toEqual([rule, p("ax"), later, p("b")]);
  });

  it("removes one", () => {
    const e = opened();
    expect(saves(e.send({ _tag: "EntryRemoved", id: `${rule}#0` }))).toHaveLength(1);
    expect(e.open().text).toEqual([later, p("b")]);
  });

  it("drops emptied entries and finishes the new one when the day is left", () => {
    const e = opened();
    e.send({
      _tag: "Edited",
      region: { _tag: "Entry", id: `${rule}#0` },
      before: [p("a")],
      after: [],
      seq: 1,
    });
    expect(e.open().text).toEqual([rule, later, p("b")]);
    e.send({ _tag: "Left" });
    expect(e.open().text).toEqual([later, p("b")]);
  });
});

describe("which layout a day has", () => {
  const mode = (on: string, stored: Note | null, now = today) => {
    const e = run(day(on), now);
    e.load(stored);
    return modeOf(e.open());
  };

  it("depends on its age and on whether it was empty", () => {
    const some = note([p("a")], 1);
    expect(mode("26-12-2026", some)).toBe("entries");
    expect(mode("25-12-2026", some)).toBe("page");
    expect(mode("24-12-2026", some)).toBe("closed");
    expect(mode("24-12-2026", null)).toBe("page");
    expect(mode("25-11-2026", null)).toBe("closed");
  });

  it("stays open for an older day while it is being filled, and closes once left", () => {
    const e = run(day("24-12-2026"));
    e.load(null);
    e.type([], [p("a")]);
    e.send({ _tag: "Saved", note: note([p("a")], 1) });
    expect(modeOf(e.open())).toBe("page");
    e.send({ _tag: "Left" });
    expect(modeOf(e.open())).toBe("closed");
  });

  it("moves on at midnight, after the entry being written is finished", () => {
    const e = run();
    e.load(null);
    e.write([], [p("h")]);
    e.send({ _tag: "DayPassed", today: tomorrow });
    expect(modeOf(e.open())).toBe("entries");
    e.send({ _tag: "EntryFinished" });
    expect(modeOf(e.open())).toBe("page");
    e.send({ _tag: "DayPassed", today: day("28-12-2026") });
    expect(modeOf(e.open())).toBe("closed");
  });

  it("waits at midnight until the user stops writing in an entry", () => {
    const e = run();
    e.load(note([rule, p("a")], 1));
    const region = { _tag: "Entry", id: `${rule}#0` } as const;
    const edit = (before: string, after: string, seq: number) =>
      e.send({ _tag: "Edited", region, before: [p(before)], after: [p(after)], seq });
    expect(edit("a", "ab", 1)).toContainEqual({ _tag: "FinishLater", key: "finish", seconds: 600 });
    e.send({ _tag: "DayPassed", today: tomorrow });
    edit("ab", "abc", 2);
    expect(modeOf(e.open())).toBe("entries");
    e.send({ _tag: "CaretLeft" });
    expect(modeOf(e.open())).toBe("page");
    expect(e.open().text).toEqual([rule, p("abc")]);
  });

  it("waits at midnight until the user stops writing in yesterday's note", () => {
    const e = run(day("25-12-2026"));
    e.load(note([p("a")], 1));
    e.type([p("a")], [p("ab")]);
    e.send({ _tag: "DayPassed", today: tomorrow });
    expect(modeOf(e.open())).toBe("page");
    e.send({ _tag: "EntryFinished" });
    expect(modeOf(e.open())).toBe("closed");
  });

  it("keeps the box after midnight while the new entry is rephrased", () => {
    const e = run();
    e.load(null);
    e.write([], [p("h")]);
    e.send({ _tag: "DayPassed", today: tomorrow });
    e.write([p("h")], ["<div><br></div>"]);
    expect(modeOf(e.open())).toBe("entries");
    e.write([], [p("again")]);
    e.send({ _tag: "CaretLeft" });
    // The entry in the box is not finished yet.
    expect(modeOf(e.open())).toBe("entries");
    e.send({ _tag: "EntryFinished" });
    expect(modeOf(e.open())).toBe("page");
    expect(e.open().text).toEqual([rule, p("again")]);
  });

  it("is decided again when an older day is opened again", () => {
    const e = run(day("20-12-2026"));
    e.load(null);
    e.send({ _tag: "Left" });
    e.send({ _tag: "Read", note: note([p("from elsewhere")], 1), epoch: 0 });
    e.send({ _tag: "Entered" });
    expect(modeOf(e.open())).toBe("closed");
  });

  it("never changes a closed day by looking at it", () => {
    const e = run(day("20-12-2026"));
    e.load(note([rule, "<div><br></div>", later, p("b")], 1));
    expect(e.send({ _tag: "Left" })).toEqual([]);
    expect(e.open().text).toHaveLength(4);
  });

  it("keeps a keystroke that arrives after the day has closed", () => {
    const e = run(day("25-12-2026"));
    e.load(note([p("a")], 1));
    e.send({ _tag: "DayPassed", today: tomorrow });
    expect(saves(e.type([p("a")], [p("ab")]))).toHaveLength(1);
  });

  it("learns about midnight while loading", () => {
    const e = run();
    e.send({ _tag: "DayPassed", today: tomorrow });
    e.load(null);
    expect(modeOf(e.open())).toBe("page");
  });
});

it("never erases weather: a save carries text only", () => {
  const e = run();
  e.load({ ...note([p("a")], 1), weather });
  const [save] = saves(e.type([p("a")], [p("b")]));
  expect(save).toMatchObject({ blocks: [p("b")], base: { weather } });
});

it("says when both versions of a place were kept", () => {
  const e = run();
  e.load(note([p("a")], 1));
  e.type([p("a")], [p("mine")]);
  e.send({ _tag: "SaveFailed", error: new StoreFull() });
  const commands = e.send({ _tag: "Read", note: note([p("theirs")], 2), epoch: 0 });
  expect(e.open().text).toHaveLength(2);
  expect(commands).toContainEqual({ _tag: "TellKeptBoth" });
});

it("knows whether closing the page would lose something", () => {
  const e = run();
  expect(isUnsaved(e.state())).toBe(false);
  e.load(null);
  expect(isUnsaved(e.state())).toBe(false);
  e.type([], [p("a")]);
  expect(isUnsaved(e.state())).toBe(true);
  e.send({ _tag: "SaveFailed", error: new StoreFull() });
  expect(isUnsaved(e.state())).toBe(true);
  e.send({ _tag: "RetryDue" });
  e.send({ _tag: "Saved", note: note([p("a")], 1) });
  expect(isUnsaved(e.state())).toBe(false);
});

describe("an image that has been stored", () => {
  const image = '<div><img data-image-id="i"></div>';
  const line = "<div><br></div>";
  const place = { index: 0, block: p("a") };

  it("comes after the line where the caret was, wherever that is now", () => {
    const e = run();
    e.load(note([p("new"), p("a"), p("b")], 1));
    e.send({ _tag: "ImagesAdded", region: { _tag: "Note" }, place, images: [image] });
    expect(e.open().text).toEqual([p("new"), p("a"), image, p("b")]);
    expect(saves(e.commands())).toHaveLength(1);
  });

  it("comes at the same height if the line has changed", () => {
    const e = run();
    e.load(note([p("a!"), p("b")], 1));
    e.send({ _tag: "ImagesAdded", region: { _tag: "Note" }, place, images: [image] });
    expect(e.open().text).toEqual([p("a!"), image, p("b")]);
  });

  it("gets a line to write on after it at the end, and comes before an empty line", () => {
    const e = run();
    e.load(note([line], 1));
    const at = { index: 0, block: line };
    e.send({ _tag: "ImagesAdded", region: { _tag: "Note" }, place: at, images: [image] });
    expect(e.open().text).toEqual([image, line]);
  });

  it("begins a new entry, which goes on in the box", () => {
    const e = run();
    e.load(null);
    const region = { _tag: "Composer", rule } as const;
    e.send({ _tag: "ImagesAdded", region, place: null, images: [image] });
    expect(e.open().text).toEqual([rule, image, line]);
    expect(e.open().composer).not.toBeNull();
    expect(e.commands()).toContainEqual({ _tag: "FinishLater", key: "finish", seconds: 600 });
    // The user began to write while the image was being stored.
    const second = '<div><img data-image-id="j"></div>';
    e.send({ _tag: "ImagesAdded", region: { ...region, rule: later }, place: null, images: [second] });
    expect(e.open().text).toEqual([rule, image, second, line]);
  });

  it("goes to the entry it was meant for, also when that is finished", () => {
    const e = run();
    e.load(null);
    e.write([], [p("a")]);
    const id = e.open().composer ?? "";
    e.send({ _tag: "EntryFinished" });
    e.write([], [p("b")], later);
    e.send({ _tag: "ImagesAdded", region: { _tag: "Entry", id }, place, images: [image] });
    expect(e.open().text).toEqual([rule, p("a"), image, line, later, p("b")]);
  });

  it("comes before the empty line with the caret, between two others", () => {
    const e = run();
    e.load(note([p("a"), line, p("b")], 1));
    const at = { index: 1, block: line };
    e.send({ _tag: "ImagesAdded", region: { _tag: "Note" }, place: at, images: [image] });
    expect(e.open().text).toEqual([p("a"), image, line, p("b")]);
  });

  it("brings its entry back if the user has emptied that in the meantime", () => {
    const e = run();
    e.load(null);
    e.write([], [p("a")]);
    const id = e.open().composer ?? "";
    e.write([p("a")], [line]);
    expect(e.open().text).toEqual([]);
    e.send({ _tag: "ImagesAdded", region: { _tag: "Entry", id }, place, images: [image] });
    expect(e.open().text).toEqual([rule, image, line]);
  });
});
