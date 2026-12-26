import type { JournalId, SyncPermit } from "@ichinichi/contracts";
import { Effect, Redacted, Schema } from "effect";
import { parseRecoveryKey, type JournalKey, type RecoveryKey } from "./keys";
import { contextOf, decrypt, deriveAesKey, encrypt } from "./primitives";

/** Not the recovery key that was shown, or not all of it. */
export class RecoveryKeyMismatch extends Schema.TaggedError<RecoveryKeyMismatch>()(
  "RecoveryKeyMismatch",
  {},
) {}

// The brand exists only in the type, so there is no way to create it but a cast.
const permitFor = (journalId: JournalId) => ({ journalId }) as SyncPermit;

/** The first permit for a journal. Later ones come from a receipt. */
export const confirmRecoveryKey = Effect.fn("confirmRecoveryKey")(function* (
  journalId: JournalId,
  shown: RecoveryKey,
  typed: string,
) {
  const entered = yield* Effect.mapError(parseRecoveryKey(typed), () => new RecoveryKeyMismatch());
  if (Redacted.value(entered) !== Redacted.value(shown)) return yield* new RecoveryKeyMismatch();
  return permitFor(journalId);
});

/**
 * Remembers that the recovery key was confirmed, so that a restart or a second
 * device does not ask again. Its encoded form is plain JSON and safe to store on
 * the server, which cannot make one. If it is lost, damaged or from a newer app,
 * have the user confirm the recovery key again.
 */
export const SyncReceipt = Schema.Struct({
  v: Schema.Literal(1),
  nonce: Schema.Uint8ArrayFromBase64,
  proof: Schema.Uint8ArrayFromBase64,
});
export type SyncReceipt = typeof SyncReceipt.Type;

/** For another journal or key, or altered. */
export class InvalidReceipt extends Schema.TaggedError<InvalidReceipt>()("InvalidReceipt", {}) {}

const receiptKey = (key: JournalKey) => deriveAesKey(Redacted.value(key), "receipt-key");
const receiptContext = (journalId: JournalId) => contextOf("ichinichi/sync-receipt", 1, journalId);

/** `key` must be the key of the journal that the permit is for. */
export const createReceipt = Effect.fn("createReceipt")(function* (
  permit: SyncPermit,
  key: JournalKey,
): Effect.fn.Return<SyncReceipt> {
  // Nothing to hide, so the text is empty and only the authentication tag remains.
  const context = receiptContext(permit.journalId);
  const { nonce, ciphertext } = yield* encrypt(yield* receiptKey(key), new Uint8Array(), context);
  return { v: 1, nonce, proof: ciphertext };
});

export const permitFromReceipt = Effect.fn("permitFromReceipt")(function* (
  journalId: JournalId,
  key: JournalKey,
  receipt: SyncReceipt,
) {
  const context = receiptContext(journalId);
  const opened = yield* decrypt(yield* receiptKey(key), receipt.nonce, receipt.proof, context);
  if (!opened) return yield* new InvalidReceipt();
  return permitFor(journalId);
});
