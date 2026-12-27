import { Effect, type Scope } from "effect";

type Release = () => void;

/** Null when `patience` milliseconds were not enough. */
const request = (name: string, patience?: number): Effect.Effect<Release | null> =>
  Effect.callback((resume) => {
    if (typeof navigator === "undefined" || !navigator.locks) {
      return resume(Effect.succeed(() => undefined));
    }
    const waiting = new AbortController();
    const giveUp = () => waiting.abort();
    const timer = patience === undefined ? undefined : setTimeout(giveUp, patience);
    let release: Release | undefined;
    navigator.locks
      .request(name, { signal: waiting.signal }, () => {
        clearTimeout(timer);
        return new Promise<void>((resolve) => {
          release = resolve;
          resume(Effect.succeed(resolve));
        });
      })
      .catch(() => resume(Effect.succeed(null)));
    return Effect.sync(() => {
      clearTimeout(timer);
      giveUp();
      // It may have been granted in the same moment.
      release?.();
    });
  });

/**
 * Waits for a lock that all tabs share, and holds it until the scope closes. The
 * browser releases it too when the page goes away. Returns whether it has the lock:
 * false only if `patience` milliseconds were not enough. Without support in the
 * browser it always has.
 */
export const holdLock = (
  name: string,
  patience?: number,
): Effect.Effect<boolean, never, Scope.Scope> =>
  // Interruptible, or closing the app would wait for other tabs.
  Effect.acquireRelease(
    request(name, patience),
    (release) => Effect.sync(() => release?.()),
    { interruptible: true },
  ).pipe(Effect.map((release) => release !== null));
