import { Effect } from "effect";

/**
 * Waits for a lock that all tabs share, and returns what releases it. The browser
 * releases it too when the page goes away. Without support there is no waiting.
 */
export const lock = (name: string): Effect.Effect<() => void> =>
  Effect.callback((resume) => {
    if (typeof navigator === "undefined" || !navigator.locks) {
      return resume(Effect.succeed(() => undefined));
    }
    const waiting = new AbortController();
    navigator.locks
      .request(
        name,
        { signal: waiting.signal },
        () => new Promise<void>((release) => resume(Effect.succeed(release))),
      )
      // Only when the wait was given up.
      .catch(() => undefined);
    return Effect.sync(() => waiting.abort());
  });
