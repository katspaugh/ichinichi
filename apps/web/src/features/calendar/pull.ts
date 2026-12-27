import type { Step } from "@ichinichi/machine";
import type { Connection } from "../../platform/hooks";

/** How far a finger has to pull before letting go opens another note, in pixels. */
const FAR = 100;
/** The page follows the finger only a little, as if it were held back. */
const RESISTANCE = 0.3;

interface Touch {
  /** Where the finger came down. */
  readonly from: number;
  readonly atTop: boolean;
  readonly atBottom: boolean;
}

export type PullState =
  | { readonly _tag: "Idle" }
  /** A finger is down, and there is nothing to scroll in at least one direction. */
  | (Touch & { readonly _tag: "Touching" })
  | (Touch & { readonly _tag: "Pulling"; readonly by: number });

export type PullEvent =
  | {
      readonly _tag: "Touched";
      readonly y: number;
      readonly fingers: number;
      readonly atTop: boolean;
      readonly atBottom: boolean;
    }
  | {
      readonly _tag: "Moved";
      readonly y: number;
      /** Text is selected, or the caret is in a text. */
      readonly isEditing: boolean;
    }
  | { readonly _tag: "Released" }
  /** The phone took the touch away, as for a call. */
  | { readonly _tag: "Cancelled" };

export type PullCommand =
  /** Instead of scrolling. */
  | { readonly _tag: "Shift"; readonly by: number }
  | { readonly _tag: "LetGo" }
  /** -1 is the note before, 1 the one after. */
  | { readonly _tag: "Open"; readonly step: -1 | 1 };

type Next = Step<PullState, PullCommand>;

/** Pulling a page past its top or bottom, which opens the note before or after it. */
export const transition = (state: PullState, event: PullEvent): Next => {
  if (event._tag === "Touched") {
    const { y, fingers, atTop, atBottom } = event;
    // A second finger zooms.
    if (fingers > 1) return cancelled(state);
    return [atTop || atBottom ? { _tag: "Touching", from: y, atTop, atBottom } : { _tag: "Idle" }];
  }
  if (state._tag === "Idle") return [state];
  switch (event._tag) {
    case "Moved": {
      if (event.isEditing) return cancelled(state);
      const { from, atTop, atBottom } = state;
      const by = event.y - from;
      if ((by > 0 && atTop) || (by < 0 && atBottom)) {
        return [
          { _tag: "Pulling", from, atTop, atBottom, by },
          [{ _tag: "Shift", by: by * RESISTANCE }],
        ];
      }
      const next: PullState = { _tag: "Touching", from, atTop, atBottom };
      return state._tag === "Pulling" ? [next, [{ _tag: "LetGo" }]] : [state];
    }
    case "Released": {
      const [next, commands = []] = cancelled(state);
      if (state._tag !== "Pulling" || Math.abs(state.by) <= FAR) return [next, commands];
      return [next, [...commands, { _tag: "Open", step: state.by > 0 ? -1 : 1 }]];
    }
    case "Cancelled":
      return cancelled(state);
  }
};

const cancelled = (state: PullState): Next =>
  state._tag === "Pulling" ? [{ _tag: "Idle" }, [{ _tag: "LetGo" }]] : [{ _tag: "Idle" }];

/**
 * Like the arrow keys, a pull does not leave a text that is being edited. An empty one
 * does not count: the box of today has the caret from the start.
 */
function isEditing(): boolean {
  if (window.getSelection()?.isCollapsed === false) return true;
  const focused = document.activeElement;
  return (
    focused instanceof HTMLElement &&
    focused.isContentEditable &&
    !focused.hasAttribute("data-empty")
  );
}

/**
 * Connects the element that scrolls. Works on the events directly, without a queue:
 * the browser wants to know at once whether it should scroll.
 */
export function connectPull(element: HTMLElement): Connection<(step: -1 | 1) => void> {
  let open: (step: -1 | 1) => void = () => undefined;
  let state: PullState = { _tag: "Idle" };
  const { style } = element;
  /** Returns whether the page is pulled instead of scrolled. */
  const send = (event: PullEvent): boolean => {
    const [next, commands = []] = transition(state, event);
    state = next;
    for (const command of commands) {
      switch (command._tag) {
        case "Shift":
          // Not a `transform`, or the date, which is `fixed` on wide screens, would jump.
          style.transition = "";
          style.top = `${command.by}px`;
          break;
        case "LetGo":
          style.transition = "top 200ms ease-out";
          style.top = "0px";
          break;
        case "Open":
          open(command.step);
      }
    }
    return next._tag === "Pulling";
  };

  const listeners = new AbortController();
  const { signal } = listeners;
  element.addEventListener(
    "touchstart",
    ({ touches }) => {
      send({
        _tag: "Touched",
        y: touches[0].clientY,
        fingers: touches.length,
        atTop: element.scrollTop <= 0,
        atBottom: element.scrollTop + element.clientHeight >= element.scrollHeight - 1,
      });
    },
    { passive: true, signal },
  );
  element.addEventListener(
    "touchmove",
    (event) => {
      const isPulled = send({
        _tag: "Moved",
        y: event.touches[0].clientY,
        isEditing: isEditing(),
      });
      // Once the browser scrolls, it no longer asks.
      if (isPulled && event.cancelable) event.preventDefault();
    },
    { passive: false, signal },
  );
  element.addEventListener("touchend", () => void send({ _tag: "Released" }), { signal });
  element.addEventListener("touchcancel", () => void send({ _tag: "Cancelled" }), { signal });
  return {
    show: (next) => void (open = next),
    disconnect: () => {
      listeners.abort();
      style.transition = "";
      style.top = "";
    },
  };
}
