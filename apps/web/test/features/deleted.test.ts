import { parseDay, type Day } from "@ichinichi/core";
import { StoreFull } from "@ichinichi/contracts";
import { describe, expect, it } from "vitest";
import {
  machine,
  type DeletedCommand,
  type DeletedEvent,
  type DeletedState,
} from "../../src/features/deleted/machine";

const day = parseDay("25-12-2026") as Day;
const other = parseDay("24-12-2026") as Day;
const error = new StoreFull();
const look = { _tag: "Look", key: "look", day };

const after = (...events: DeletedEvent[]) =>
  events.reduce<readonly [DeletedState, ReadonlyArray<DeletedCommand>]>(
    ([state], event) => {
      const [next, commands = []] = machine.transition(state, event);
      return [next, commands];
    },
    [machine.initial[0], []],
  );
const shown: DeletedEvent = { _tag: "DayShown", day };
const blocks = ["<div>gone</div>"];
const deleted: DeletedEvent = { _tag: "Looked", day, blocks };
const rewritten: DeletedEvent = { _tag: "Looked", day, blocks: null };
const asked: DeletedEvent = { _tag: "RestoreAsked" };
const failed: DeletedEvent = { _tag: "RestoreFailed", day, error };

describe("the machine of deleted notes", () => {
  it("looks when a day is shown, when its note changes, and when the page wakes up", () => {
    expect(after(shown)).toEqual([{ _tag: "Nothing", day }, [look]]);
    expect(after(shown, { _tag: "Changed", day })[1]).toEqual([look]);
    expect(after(shown, { _tag: "Woke" })[1]).toEqual([look]);
    expect(after(shown, { _tag: "Changed", day: other })[1]).toEqual([]);
    expect(after({ _tag: "Woke" })).toEqual([{ _tag: "Away" }, []]);
  });

  it("ignores answers about a day that is no longer shown", () => {
    const next: DeletedEvent = { _tag: "DayShown", day: other };
    expect(after(shown, next, deleted)[0]).toEqual({ _tag: "Nothing", day: other });
    expect(after(shown, deleted, asked, next, failed)[0]).toEqual({ _tag: "Nothing", day: other });
    // The next day may be shown before this one has gone.
    expect(after(shown, next, { _tag: "DayLeft", day })[0]).toEqual({
      _tag: "Nothing",
      day: other,
    });
    expect(after(shown, { _tag: "DayLeft", day }, deleted)[0]).toEqual({ _tag: "Away" });
  });

  it("restores once, and only what was deleted", () => {
    expect(after(shown, asked)).toEqual([{ _tag: "Nothing", day }, []]);
    expect(after(shown, deleted, asked)).toEqual([
      { _tag: "Restoring", day, blocks },
      [{ _tag: "Restore", day, blocks }],
    ]);
    expect(after(shown, deleted, asked, asked)[1]).toEqual([]);
    expect(after(shown, deleted, asked, rewritten)[0]).toEqual({ _tag: "Restoring", day, blocks });
    expect(after(shown, deleted, asked, { _tag: "Restored", day })).toEqual([
      { _tag: "Nothing", day },
      [look],
    ]);
  });

  it("no longer offers it when there is new text", () => {
    expect(after(shown, deleted)[0]).toEqual({ _tag: "Deleted", day, blocks });
    expect(after(shown, deleted, rewritten)[0]).toEqual({ _tag: "Nothing", day });
  });

  it("keeps the text when restoring fails, even if the journal has new text by then", () => {
    const notRestored = { _tag: "NotRestored", day, blocks, error };
    expect(after(shown, deleted, asked, failed)[0]).toEqual(notRestored);
    expect(after(shown, deleted, asked, failed, rewritten)[0]).toEqual(notRestored);
    expect(after(shown, deleted, asked, failed, rewritten, asked)[1]).toEqual([
      { _tag: "Restore", day, blocks },
    ]);
  });

  it("offers the newest text when that was written and deleted after restoring failed", () => {
    const newer = ["<div>newer</div>"];
    const again: DeletedEvent = { _tag: "Looked", day, blocks: newer };
    const [state] = after(shown, deleted, asked, failed, rewritten, again);
    expect(state).toEqual({ _tag: "Deleted", day, blocks: newer });
    expect(after(shown, deleted, asked, failed, rewritten, again, asked)[1]).toEqual([
      { _tag: "Restore", day, blocks: newer },
    ]);
    // While it is being restored, news waits. It looks again when that has failed.
    expect(after(shown, deleted, asked, again)[0]).toMatchObject({ _tag: "Restoring", blocks });
    expect(after(shown, deleted, asked, again, failed)[1]).toEqual([look]);
  });

  it("goes on saying that restoring failed when nothing else happened", () => {
    const same: DeletedEvent = { _tag: "Looked", day, blocks: [...blocks] };
    expect(after(shown, deleted, asked, failed, same)[0]).toMatchObject({ _tag: "NotRestored" });
  });
});
