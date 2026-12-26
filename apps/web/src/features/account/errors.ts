import type { RemoteError, StoreError } from "@ichinichi/contracts";
import type {
  InvalidRecoveryKey,
  KeyDerivationFailed,
  NewerSlotFormat,
  PasswordCheckUnavailable,
  PasswordTooShort,
  PasswordTooWeak,
  RecoveryKeyMismatch,
  WrongSecret,
} from "@ichinichi/crypto";
import { Schema } from "effect";
import type { Crashed } from "../../platform/crashed";
import type { OwnedByOther } from "./registry";

export class WrongCredentials extends Schema.TaggedError<WrongCredentials>()("WrongCredentials", {}) {}
export class AccountExists extends Schema.TaggedError<AccountExists>()("AccountExists", {}) {}
export class EmailNotConfirmed extends Schema.TaggedError<EmailNotConfirmed>()("EmailNotConfirmed", {}) {}
export class InvalidEmail extends Schema.TaggedError<InvalidEmail>()("InvalidEmail", {}) {}
export class TooManyAttempts extends Schema.TaggedError<TooManyAttempts>()("TooManyAttempts", {}) {}
/** A link from an email that is too old, or was used before. */
export class LinkExpired extends Schema.TaggedError<LinkExpired>()("LinkExpired", {}) {}
export class WrongCurrentPassword extends Schema.TaggedError<WrongCurrentPassword>()(
  "WrongCurrentPassword",
  {},
) {}
export class PasswordsDiffer extends Schema.TaggedError<PasswordsDiffer>()("PasswordsDiffer", {}) {}

export type SignInError =
  | RemoteError
  | WrongCredentials
  | AccountExists
  | EmailNotConfirmed
  | InvalidEmail
  | TooManyAttempts
  | LinkExpired;

export type AccountError =
  | SignInError
  | StoreError
  | PasswordTooShort
  | PasswordTooWeak
  | PasswordCheckUnavailable
  | PasswordsDiffer
  | WrongCurrentPassword
  | KeyDerivationFailed
  | InvalidRecoveryKey
  | RecoveryKeyMismatch
  | WrongSecret
  | NewerSlotFormat
  | OwnedByOther
  | Crashed;

/** What went wrong and what to do about it. Null for errors that any feature can meet. */
export function explainAccountError(error: AccountError): string | null {
  switch (error._tag) {
    case "WrongCredentials":
      return "Invalid email or password.";
    case "AccountExists":
      return "An account with this email already exists.";
    case "EmailNotConfirmed":
      return "Open the link in the email we sent you first. Then sign in.";
    case "InvalidEmail":
      return "Please enter a valid email address.";
    case "TooManyAttempts":
      return "Too many attempts. Wait a few minutes, then try again.";
    case "LinkExpired":
      return "This link has expired or was used before. Ask for a new one.";
    case "Offline":
      return "The server cannot be reached. Check your connection, then try again.";
    case "Unauthorized":
      return "You have been signed out. Enter your password again.";
    case "Rejected":
      return "The server refused this. Try again later. Your notes are safe on this device.";
    case "PasswordTooShort":
      return `Use at least ${error.minimum} characters. A few unrelated words work well.`;
    case "PasswordTooWeak":
      return "This password is easy to guess. A few unrelated words work well.";
    case "PasswordCheckUnavailable":
      return "The password could not be checked. Check your connection, then try again.";
    case "WrongCurrentPassword":
      return "The current password is not right.";
    case "PasswordsDiffer":
      return "Passwords do not match.";
    case "KeyDerivationFailed":
      return "This device could not process the password. Close other tabs or apps, then try again.";
    case "InvalidRecoveryKey":
      return "This is not a complete recovery key. Check it for typing mistakes.";
    case "RecoveryKeyMismatch":
      return "This is not the recovery key you were just shown. Type all of it.";
    case "WrongSecret":
      return "This does not open your notes.";
    case "OwnedByOther":
      return "The notes on this device belong to another account.";
    case "NewerSlotFormat":
      return "A newer version of the app has locked these notes. Reload to update, then try again.";
    default:
      return null;
  }
}
