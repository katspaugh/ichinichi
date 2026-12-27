import { Effect, type Scope } from "effect";

type Release = () => void;
/** Why there is no lock. `unknown`: the browser cannot tell whether another tab has it. */
type Refusal = "held" | "unknown";

const request = (name: string, patience?: number): Effect.Effect<Release | Refusal> =>
  Effect.callback((resume) => {
    if (typeof navigator === "undefined" || !navigator.locks) {
      return resume(Effect.succeed("unknown"));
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
      .catch(() => resume(Effect.succeed(waiting.signal.aborted ? "held" : "unknown")));
    return Effect.sync(() => {
      clearTimeout(timer);
      giveUp();
      // It may have been granted in the same moment.
      release?.();
    });
  });

/**
 * Waits for a lock that all tabs share, and holds it until the scope closes. The
 * browser releases it too when the page goes away. `held` means that another tab
 * still had it after `patience` milliseconds. `unknown` means that the browser has no
 * locks, or refused.
 */
export const holdLock = (
  name: string,
  patience?: number,
): Effect.Effect<"mine" | Refusal, never, Scope.Scope> =>
  // Interruptible, or closing the app would wait for other tabs.
  Effect.acquireRelease(
    request(name, patience),
    (lock) => Effect.sync(() => void (typeof lock === "function" && lock())),
    { interruptible: true },
  ).pipe(Effect.map((lock) => (typeof lock === "function" ? "mine" : lock)));
