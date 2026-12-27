import { StoreFull } from "@ichinichi/contracts";
import { describe, expect, it } from "vitest";
import { buttonLabel, machine, type ExportEvent, type ExportState } from "../../../src/features/export/machine";
import type { Missing } from "../../../src/features/export/collect";

const { transition } = machine;
const [idle] = machine.initial;
const after = (state: ExportState, ...events: ExportEvent[]) =>
  events.reduce((current, event) => transition(current, event)[0], state);
const missing: Missing[] = [{ _tag: "Note", day: null, reason: new StoreFull() }];
const running = after(idle, { _tag: "Asked" });

describe("export", () => {
  it("runs once at a time", () => {
    expect(transition(idle, { _tag: "Asked" })[1]).toEqual([{ _tag: "Export" }]);
    expect(transition(running, { _tag: "Asked" })).toEqual([running]);
    expect(buttonLabel(running)).toBe("Exporting...");
  });

  it("says that it is done for two seconds", () => {
    const [done, commands] = transition(running, { _tag: "Exported", notes: 3, missing: [] });
    expect(buttonLabel(done)).toBe("Exported!");
    expect(commands).toEqual([{ _tag: "ResetLater", key: "reset" }]);
    expect(after(done, { _tag: "ResetDue" })).toEqual(idle);
    expect(buttonLabel(idle)).toBe("Export as Markdown");
  });

  it("keeps the list of what is missing until the next export", () => {
    const done = after(running, { _tag: "Exported", notes: 3, missing }, { _tag: "ResetDue" });
    expect(done).toMatchObject({ _tag: "Done", missing });
    expect(buttonLabel(done)).toBe("Export as Markdown");
    expect(after(done, { _tag: "Asked" })).toEqual(running);
  });

  it("says when there is nothing to export", () => {
    const empty = after(running, { _tag: "Exported", notes: 0, missing: [] });
    expect(buttonLabel(empty)).toBe("No notes to export");
    expect(after(empty, { _tag: "ResetDue" })).toEqual(idle);
  });

  it("says that it failed and why, until the next try", () => {
    const failed = after(running, { _tag: "Failed", error: new StoreFull() });
    expect(buttonLabel(failed)).toBe("Export failed");
    expect(after(failed, { _tag: "ResetDue" })).toBe(failed);
    expect(after(failed, { _tag: "Asked" })).toEqual(running);
  });

  it("is not reset by the timer of an earlier one", () => {
    expect(after(running, { _tag: "ResetDue" })).toBe(running);
  });
});
