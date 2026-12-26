import { Context, Effect, Layer, type Scope } from "effect";

/**
 * Lets one tab at a time do the syncing. It only saves traffic: the stores are
 * safe to use from several tabs, so losing the lock can never cost an edit. An
 * implementation may therefore take it from a hidden tab the browser has frozen.
 */
export class SyncLock extends Context.Service<
  SyncLock,
  {
    /**
     * Waits for this tab's turn and keeps it until the scope closes. `lost`
     * completes if another tab takes over before that.
     */
    readonly acquire: Effect.Effect<{ readonly lost: Effect.Effect<void> }, never, Scope.Scope>;
  }
>()("@ichinichi/sync/SyncLock") {}

/** For an app that can only have one window, and for tests. */
export const unsharedLock: Layer.Layer<SyncLock> = Layer.succeed(
  SyncLock,
  SyncLock.of({ acquire: Effect.succeed({ lost: Effect.never }) }),
);
