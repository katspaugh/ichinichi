import { Effect } from "effect";

type Release = () => void;

function request(name: string, options: LockOptions): Effect.Effect<Release | null> {
  return Effect.callback((resume) => {
    if (typeof navigator === "undefined" || !navigator.locks) {
      return resume(Effect.succeed(() => undefined));
    }
    const waiting = new AbortController();
    navigator.locks
      // A browser does not allow both options together.
      .request(name, options.ifAvailable ? options : { signal: waiting.signal }, (lock) => {
        if (!lock) return resume(Effect.succeed(null));
        return new Promise<void>((release) => resume(Effect.succeed(release)));
      })
      // Only when the wait was given up.
      .catch(() => undefined);
    return Effect.sync(() => waiting.abort());
  });
}

/**
 * Waits for a lock that all tabs share, and returns what releases it. The browser
 * releases it too when the page goes away. Without support there is no waiting.
 */
export const lock = (name: string): Effect.Effect<Release> =>
  Effect.map(request(name, {}), (release) => release ?? (() => undefined));

/** The same without waiting. Null if another tab, or this one, has the lock. */
export const tryLock = (name: string): Effect.Effect<Release | null> =>
  request(name, { ifAvailable: true });
