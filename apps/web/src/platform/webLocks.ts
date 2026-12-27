import { SyncLock } from "@ichinichi/sync";
import { Effect, Layer } from "effect";
import { holdLock } from "./locks";

/**
 * One tab at a time holds a lock, and the browser hands it on when that tab closes or
 * crashes. Without Web Locks every tab gets it: two engines cost traffic, not notes.
 */
export const webLock = (name: string): Layer.Layer<SyncLock> =>
  Layer.succeed(SyncLock, SyncLock.of({ held: Effect.asVoid(holdLock(name)) }));
