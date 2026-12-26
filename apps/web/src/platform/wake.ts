import { Stream } from "effect";

/**
 * Emits when the page can be seen again. Until then the browser may have stopped
 * its timers and dropped messages from other tabs.
 */
export const wakes: Stream.Stream<void> =
  typeof document === "undefined"
    ? Stream.empty
    : Stream.fromEventListener(document, "visibilitychange").pipe(
        Stream.filter(() => document.visibilityState === "visible"),
        Stream.map(() => undefined),
      );
