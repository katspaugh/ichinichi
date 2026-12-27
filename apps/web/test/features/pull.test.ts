import { expect, it } from "vitest";
import {
  transition,
  type PullCommand,
  type PullEvent,
  type PullState,
} from "../../src/features/calendar/pull";

const after = (...events: PullEvent[]) =>
  events.reduce<readonly [PullState, ReadonlyArray<PullCommand>]>(
    ([state], event) => {
      const [next, commands = []] = transition(state, event);
      return [next, commands];
    },
    [{ _tag: "Idle" }, []],
  );
const touch = (edges: { atTop?: boolean; atBottom?: boolean }, fingers = 1): PullEvent => ({
  _tag: "Touched",
  y: 300,
  fingers,
  atTop: false,
  atBottom: false,
  ...edges,
});
const top = touch({ atTop: true });
const bottom = touch({ atBottom: true });
const both = touch({ atTop: true, atBottom: true });
const move = (by: number, isSelecting = false): PullEvent => ({
  _tag: "Moved",
  y: 300 + by,
  isSelecting,
});
const released: PullEvent = { _tag: "Released" };
const letGo = { _tag: "LetGo" };

it("opens the note before with a long pull down at the top, and the one after at the bottom", () => {
  expect(after(top, move(101), released)).toEqual([
    { _tag: "Idle" },
    [letGo, { _tag: "Open", step: -1 }],
  ]);
  expect(after(bottom, move(-101), released)[1]).toEqual([letGo, { _tag: "Open", step: 1 }]);
  expect(after(both, move(101), released)[1]).toContainEqual({ _tag: "Open", step: -1 });
  expect(after(both, move(-101), released)[1]).toContainEqual({ _tag: "Open", step: 1 });
});

it("follows the finger a little, and goes back after a short pull", () => {
  expect(after(top, move(100))[1]).toEqual([{ _tag: "Shift", by: 30 }]);
  expect(after(top, move(100), released)).toEqual([{ _tag: "Idle" }, [letGo]]);
  expect(after(top, move(200), move(50), released)[1]).toEqual([letGo]);
});

it("leaves scrolling alone", () => {
  expect(after(touch({}), move(200), released)).toEqual([{ _tag: "Idle" }, []]);
  expect(after(top, move(-200))[1]).toEqual([]);
  expect(after(bottom, move(200), released)).toEqual([{ _tag: "Idle" }, []]);
  // Back past the start, it scrolls again.
  expect(after(top, move(50), move(-10))[1]).toEqual([letGo]);
  expect(after(top, move(200), move(-10), released)[1]).toEqual([]);
});

it("stops for a selection, a second finger, or when the phone takes the touch away", () => {
  const stops: PullEvent[] = [move(200, true), touch({ atTop: true }, 2), { _tag: "Cancelled" }];
  for (const stop of stops) {
    expect(after(top, move(150), stop)).toEqual([{ _tag: "Idle" }, [letGo]]);
    expect(after(top, move(150), stop, move(200), released)).toEqual([{ _tag: "Idle" }, []]);
  }
});
