import { Context, Effect, Layer, type Scope } from "effect";

/**
 * Lets one tab at a time do the syncing. It only saves traffic: the stores are
 * safe to use from several tabs, so two engines at once could not cost an edit.
 */
export class SyncLock extends Context.Service<
  SyncLock,
  {
    /** Waits for the lock, and releases it when the scope closes. */
    readonly held: Effect.Effect<void, never, Scope.Scope>;
  }
>()("@ichinichi/sync/SyncLock") {}

/** For an app that can only have one window, and for tests. */
export const unsharedLock: Layer.Layer<SyncLock> = Layer.succeed(
  SyncLock,
  SyncLock.of({ held: Effect.void }),
);
