import { expect, it } from "vitest";
import { machine } from "../../src/features/settings/machine";

const { initial, transition } = machine;

it("opens one page at a time, and closes it", () => {
  const [closed] = initial;
  expect(closed).toEqual({ page: null });
  const [privacy] = transition(closed, { _tag: "Opened", page: "Privacy" });
  expect(privacy).toEqual({ page: "Privacy" });
  expect(transition(privacy, { _tag: "Opened", page: "About" })[0]).toEqual({ page: "About" });
  expect(transition(privacy, { _tag: "Closed" })[0]).toEqual({ page: null });
});
