import { SyncLock } from "@ichinichi/sync";
import { Effect, Layer } from "effect";

/**
 * One tab at a time holds a lock, and the browser hands it on when that tab closes or
 * crashes. Without Web Locks every tab gets it: two engines cost traffic, not notes.
 */
export const webLock = (name: string): Layer.Layer<SyncLock> =>
  Layer.succeed(
    SyncLock,
    SyncLock.of({
      held: Effect.acquireRelease(
        // Can be interrupted while it waits, or a tab that gave up would still get it.
        Effect.callback<() => void>((resume, signal) => {
          if (!("locks" in navigator)) return resume(Effect.succeed(() => undefined));
          navigator.locks
            .request(name, { signal }, () => new Promise<void>((release) => resume(Effect.succeed(release))))
            .catch((error: unknown) => {
              if (!signal.aborted) resume(Effect.die(error));
            });
        }),
        (release) => Effect.sync(release),
        { interruptible: true },
      ).pipe(Effect.asVoid),
    }),
  );
