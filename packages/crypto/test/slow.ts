import { Effect } from "effect";

/** For tests that run the real key derivation, or load the word lists. */
export const SLOW = 30_000;

/**
 * `runTest` allows 4 seconds. One derivation takes a second on an idle laptop and
 * several on a busy one, so these tests rely on the Vitest limit above instead.
 */
export const runSlow = <A, E>(effect: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(effect);
