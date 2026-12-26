import type { JournalId, SyncPermit } from "@ichinichi/contracts";
import { Effect, Redacted, Schema } from "effect";
import { parseRecoveryKey, type RecoveryKey } from "./keys";

/** Not the recovery key that was shown, or not all of it. */
export class RecoveryKeyMismatch extends Schema.TaggedError<RecoveryKeyMismatch>()(
  "RecoveryKeyMismatch",
  {},
) {}

/** The only place that creates a `SyncPermit`. */
export const confirmRecoveryKey = Effect.fn("confirmRecoveryKey")(function* (
  journalId: JournalId,
  shown: RecoveryKey,
  typed: string,
) {
  const entered = yield* Effect.mapError(parseRecoveryKey(typed), () => new RecoveryKeyMismatch());
  if (Redacted.value(entered) !== Redacted.value(shown)) return yield* new RecoveryKeyMismatch();
  // The brand exists only in the type, so there is no way to create it but a cast.
  return { journalId } as SyncPermit;
});
