import type { JournalId } from "./ids";

declare const permit: unique symbol;

/**
 * Proof that the user typed back their recovery key for this journal. The sync
 * engine cannot start without one. Only the crypto package may create it.
 */
export interface SyncPermit {
  readonly journalId: JournalId;
  readonly [permit]: true;
}

/** Shown before the recovery key is confirmed and on the password reset screen. */
export const RESET_WARNING =
  "Resetting your password by email does not restore your notes. " +
  "Only your recovery key or a device that is already signed in can do that.";
