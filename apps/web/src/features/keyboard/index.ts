import { Effect, Layer } from "effect";
import type { Feature } from "../../ui/feature";

/** Read by the styles of what scrolls, so that the caret can stay above the keyboard. */
const INSET = "--keyboard-inset-bottom";

/**
 * Keeps the app in place above the keyboard of an iPhone.
 *
 * There the keyboard does not make the page smaller, only the "visual viewport", the
 * part that can be seen. Safari then moves that part over the page, by itself to show
 * the caret, or with the user's finger, and the whole app seems to scroll away. No
 * style prevents that, so this moves it back. Android makes the page itself smaller,
 * because `index.html` asks for it with `interactive-widget`.
 */
const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const { style } = document.documentElement;
    // Zooming in also shows less of the page, but there the user wants to move it.
    const isZoomed = () => Math.abs(viewport.scale - 1) > 0.01;
    const stay = () => {
      if (isZoomed()) return;
      if (window.scrollX > 0 || window.scrollY > 0 || viewport.offsetTop > 0) {
        window.scrollTo(0, 0);
      }
    };
    const follow = () => {
      if (isZoomed()) return;
      const covered = window.innerHeight - viewport.height - viewport.offsetTop;
      style.setProperty(INSET, `${Math.max(0, covered)}px`);
      stay();
    };
    const listeners = new AbortController();
    const { signal } = listeners;
    viewport.addEventListener("resize", follow, { signal });
    viewport.addEventListener("scroll", follow, { signal });
    window.addEventListener("scroll", stay, { signal });
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        listeners.abort();
        style.removeProperty(INSET);
      }),
    );
    follow();
  }),
);

export const keyboard: Feature = { name: "keyboard", layer };
