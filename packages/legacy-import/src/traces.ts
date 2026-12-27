import { Effect } from "effect";
import { listDatabases } from "./databases";

/** Set by the old app once somebody has signed in, and never taken back. */
export const HAS_SIGNED_IN = "dailynote_has_logged_in_v1";

/** The storage before April 2026: one database for each account. */
export const SEALED = /^(?:dailynotes-unified|dailynote-(\d+))$/;
/** The storage since then: one database for each account and collection. */
export const PLAIN = /^rxdb-dexie-ichinichi-(.+)--\d+--(notes|images)$/;

/** What shows from outside that the old app was used in this browser. */
export interface Traces {
  /** Somebody had an account. All their notes may be on the old server only. */
  readonly hasSignedIn: boolean;
}

/** A browser may refuse even to say what is stored. */
const readFlag = Effect.try(() => localStorage.getItem(HAS_SIGNED_IN) !== null).pipe(
  Effect.orElseSucceed(() => false),
);

const hasDatabases = listDatabases.pipe(
  Effect.map((names) => names.some((name) => SEALED.test(name) || PLAIN.test(name))),
  Effect.orElseSucceed(() => false),
);

/**
 * Null if the old app was never used here, as far as the browser tells. Opens nothing, and
 * needs none of the code that reads notes, because every start of the app asks this.
 */
export const findTraces: Effect.Effect<Traces | null> = Effect.gen(function* () {
  const hasSignedIn = yield* readFlag;
  // The flag is enough. Not every browser lists its databases.
  return hasSignedIn || (yield* hasDatabases) ? { hasSignedIn } : null;
});
