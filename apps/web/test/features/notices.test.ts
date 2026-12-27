import { StoreFull, StoreUnavailable } from "@ichinichi/contracts";
import { parseDay, type Day } from "@ichinichi/core";
import { describe, expect, it } from "vitest";
import { byReason, machine } from "../../src/features/notices/machine";
import { UnreadableImage } from "../../src/platform/pictures";

const [first, second] = ["01-12-2026", "02-12-2026"].map((text) => parseDay(text) as Day);
const { transition } = machine;
const after = (...events: Parameters<typeof transition>[1][]) =>
  events.reduce((state, event) => transition(state, event)[0], machine.initial[0]);

describe("notices", () => {
  it("lists each day whose versions were both kept, once", () => {
    expect(
      after(
        { _tag: "KeptBoth", day: first },
        { _tag: "KeptBoth", day: second },
        { _tag: "KeptBoth", day: first },
      ),
    ).toMatchObject({ keptBoth: [first, second], problem: null });
  });

  it("shows the latest problem", () => {
    const [old, latest] = [new StoreFull(), new StoreUnavailable({ cause: "gone" })];
    expect(
      after({ _tag: "Problem", error: old }, { _tag: "Problem", error: latest }).problem,
    ).toBe(latest);
  });

  it("names every file that was not added, with its own reason", () => {
    const failed = [
      { _tag: "ImageNotAdded", name: "a.pdf", error: new UnreadableImage() },
      { _tag: "ImageNotAdded", name: "b.png", error: new StoreFull() },
      { _tag: "ImageNotAdded", name: "c.pdf", error: new UnreadableImage() },
    ] as const;
    expect(byReason(after(...failed).notAdded)).toEqual([
      "Not added: “a.pdf”, “c.pdf”. This browser cannot read it as an image.",
      "Not added: “b.png”. This device is out of space.",
    ]);
  });

  it("dismisses only what was read, not the messages behind it", () => {
    const behind = [
      { _tag: "KeptBoth", day: first },
      { _tag: "Problem", error: new StoreFull() },
    ] as const;
    const image = { _tag: "ImageNotAdded", name: "a", error: new StoreFull() } as const;
    expect(after(...behind, image, { _tag: "ImagesDismissed" })).toEqual(after(...behind));
  });

  it("lists days that are not saved until they are, also when the rest is dismissed", () => {
    const error = new StoreFull();
    const failed = [
      { _tag: "SaveFailed", day: first, error },
      { _tag: "SaveFailed", day: second, error },
      { _tag: "Dismissed" },
    ] as const;
    expect([...after(...failed).notSaved.keys()]).toEqual([first, second]);
    expect([...after(...failed, { _tag: "Saved", day: first }).notSaved.keys()]).toEqual([second]);
  });

  it("clears everything when dismissed", () => {
    expect(
      after(
        { _tag: "KeptBoth", day: first },
        { _tag: "Problem", error: new StoreFull() },
        { _tag: "Dismissed" },
      ),
    ).toEqual(machine.initial[0]);
  });
});
