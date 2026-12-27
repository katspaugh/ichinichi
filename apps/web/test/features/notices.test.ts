import { StoreFull, StoreUnavailable } from "@ichinichi/contracts";
import { parseDay, type Day } from "@ichinichi/core";
import { describe, expect, it } from "vitest";
import { machine } from "../../src/features/notices/machine";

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

  it("names every file that was not added, until dismissed", () => {
    const failed = ["a", "b"].map(
      (name) => ({ _tag: "ImageNotAdded", name, error: new StoreFull() }) as const,
    );
    expect(after(...failed).notAdded?.names).toEqual(["a", "b"]);
    expect(after(...failed, { _tag: "Dismissed" }).notAdded).toBeNull();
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
