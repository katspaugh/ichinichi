import type { RemoteError, StoreError } from "@ichinichi/contracts";
import {
  confirmRecoveryKey,
  createJournalKey,
  createReceipt,
  createRecoveryKey,
  parseRecoveryKey,
  permitFromReceipt,
  unwrapWithRecoveryKey,
  wrapWithPassword,
  wrapWithRecoveryKey,
  WrongSecret,
  type JournalKey,
} from "@ichinichi/crypto";
import type { JournalDirectory, JournalEntry } from "@ichinichi/remote-supabase";
import { Effect, type Redacted } from "effect";
import type { Connection } from "./server";
import { WrongCurrentPassword } from "./errors";
import { ActiveJournal, decodeReceipt, DeviceJournals, newJournalId, toReceipt } from "./journals";
import type { Draft, Found } from "./machine";
import { Passwords } from "./passwords";
import { claim, DeviceRegistry, infoOf, type Account } from "./registry";
import { encodeSlot, mayReplace, openPasswordSlots, readSlot, withNewSlot } from "./slots";

type Directory = JournalDirectory["Service"];
type Password = Redacted.Redacted<string>;

/** The journal that all devices of the account use: the one made last. */
export const currentEntry = (directory: Directory) =>
  Effect.map(directory.list, (entries) => entries.at(-1) ?? null);

/** Null unless this device has the journal, and has it for this account. */
const keyOnDevice = (account: Account, id: JournalEntry["journalId"]) =>
  Effect.scoped(
    Effect.gen(function* () {
      const owner = infoOf(yield* (yield* DeviceRegistry).read, id).account;
      if (owner?.id !== account.id) return null;
      const active = yield* ActiveJournal;
      if (active.id === id) return active.key;
      return (yield* (yield* DeviceJournals).open(id))?.key ?? null;
    }),
  );

/** The journal with its key, once the key is known. */
const withKey = Effect.fnUntraced(function* (entry: JournalEntry, key: JournalKey) {
  const { journalId } = entry;
  const receipt = decodeReceipt(entry.receipt);
  if (receipt._tag === "None") return { _tag: "Unconfirmed", entry, key } satisfies Found;
  return yield* permitFromReceipt(journalId, key, receipt.value).pipe(
    Effect.map(
      (permit): Found => ({
        _tag: "Ready",
        ready: { journalId, key, receipt: receipt.value, permit },
      }),
    ),
    Effect.catchTag("InvalidReceipt", () =>
      Effect.succeed<Found>({ _tag: "Unconfirmed", entry, key }),
    ),
  );
});

/**
 * Leaves the slot of the password that has just signed in, and no other. Not worth an
 * error: the next sign-in tries again.
 */
const setPasswordSlot = (
  directory: Directory,
  entry: JournalEntry,
  key: JournalKey,
  secret: CryptoKey,
) =>
  mayReplace(entry.passwordSlot).pipe(
    Effect.andThen(wrapWithPassword(key, secret)),
    Effect.flatMap((slot) =>
      directory.update(entry.journalId, { passwordSlot: encodeSlot(slot) }),
    ),
    Effect.ignore,
  );

/** `secret` must come from the password that has just signed in. */
export const findJournal = Effect.fn("findJournal")(function* (
  directory: Directory,
  account: Account,
  secret: CryptoKey | null,
): Effect.fn.Return<
  Found,
  RemoteError | StoreError,
  ActiveJournal | DeviceJournals | DeviceRegistry
> {
  const entry = yield* currentEntry(directory);
  if (!entry) return { _tag: "Missing" };
  const here = yield* keyOnDevice(account, entry.journalId);
  let isTooNew = false;
  const opened = secret
    ? yield* openPasswordSlots(entry.passwordSlot, secret).pipe(
        // This device may have the key, and the recovery key has a slot of its own.
        Effect.catch(() => Effect.sync(() => ((isTooNew = true), null))),
      )
    : null;
  const key = opened?.key ?? here;
  if (!key) return { _tag: "Locked", entry, isTooNew };
  // A change of the password was interrupted, or done without the key.
  if (secret && !opened?.isAlone) yield* setPasswordSlot(directory, entry, key, secret);
  return yield* withKey(entry, key);
});

/** Opens a journal with the recovery key or an earlier password. */
export const unlock = Effect.fn("unlock")(function* (
  directory: Directory,
  account: Account,
  entry: JournalEntry,
  secret: CryptoKey,
  by:
    | { readonly _tag: "RecoveryKey"; readonly typed: string }
    | { readonly _tag: "OldPassword"; readonly password: Password },
) {
  let key: JournalKey | null;
  if (by._tag === "RecoveryKey") {
    const recovery = yield* parseRecoveryKey(by.typed);
    key = yield* unwrapWithRecoveryKey(yield* readSlot(entry.recoverySlot), recovery);
  } else {
    const { wrappingKey } = yield* (yield* Passwords).derive(account.email, by.password);
    key = (yield* openPasswordSlots(entry.passwordSlot, wrappingKey))?.key ?? null;
  }
  if (!key) return yield* new WrongSecret();
  yield* setPasswordSlot(directory, entry, key, secret);
  return yield* withKey(entry, key);
});

/**
 * A new recovery key, for `known` or else for the journal that is to go into the
 * account: the one on screen, or a new one if that belongs to somebody else.
 */
export const makeDraft = Effect.fn("makeDraft")(function* (
  account: Account,
  secret: CryptoKey,
  known: { readonly journalId: JournalEntry["journalId"]; readonly key: JournalKey } | null,
): Effect.fn.Return<Draft, StoreError, ActiveJournal | DeviceJournals | DeviceRegistry> {
  const recovery = yield* createRecoveryKey;
  if (known) return { ...known, recovery, secret, isKnown: true };
  const active = yield* ActiveJournal;
  const registry = yield* (yield* DeviceRegistry).read;
  const owner = infoOf(registry, active.id).account;
  if (!owner || owner.id === account.id) {
    return { journalId: active.id, key: active.key, recovery, secret, isKnown: false };
  }
  return {
    journalId: yield* newJournalId,
    key: yield* createJournalKey,
    recovery,
    secret,
    isKnown: false,
  };
});

/** Checks the recovery key that was typed back, and makes what the server will keep. */
export const confirmDraft = Effect.fn("confirmDraft")(function* (draft: Draft, typed: string) {
  const { journalId, key, recovery, secret } = draft;
  const permit = yield* confirmRecoveryKey(journalId, recovery, typed);
  return {
    journalId,
    passwordSlot: encodeSlot(yield* wrapWithPassword(key, secret)),
    recoverySlot: encodeSlot(yield* wrapWithRecoveryKey(key, recovery)),
    receipt: toReceipt(yield* createReceipt(permit, key)),
  } satisfies JournalEntry;
});

export const storeDraft = Effect.fn("storeDraft")(function* (
  directory: Directory,
  account: Account,
  { isKnown, journalId }: Draft,
  entry: JournalEntry,
) {
  // First, so that nobody else on this device can take the notes for their own.
  yield* claim(journalId, account);
  const { recoverySlot, receipt } = entry;
  yield* isKnown
    ? directory.update(journalId, { recoverySlot, receipt })
    : directory.create(entry);
});

/**
 * Three steps, each of which can be the last. The server first keeps the key wrapped
 * by both passwords, then gets the new login secret, then drops the old slot. So
 * whichever password signs in, it also opens the journal. Without the last step an
 * old password that somebody else knows would go on opening the key.
 */
export const changePassword = Effect.fn("changePassword")(function* (
  { auth, directory }: Connection,
  account: Account,
  password: Password,
  current: Password | null,
) {
  const passwords = yield* Passwords;
  const { email } = account;
  yield* passwords.check(password, email);
  const old = current && (yield* passwords.derive(email, current));
  if (old) {
    yield* auth
      .signIn(email, old.loginSecret)
      .pipe(Effect.catchTag("WrongCredentials", () => Effect.fail(new WrongCurrentPassword())));
  }
  const next = yield* passwords.derive(email, password);
  const entry = yield* currentEntry(directory);
  const key =
    entry &&
    ((yield* keyOnDevice(account, entry.journalId)) ??
      (old && (yield* openPasswordSlots(entry.passwordSlot, old.wrappingKey))?.key) ??
      null);
  if (entry && key) {
    yield* mayReplace(entry.passwordSlot);
    const slot = yield* wrapWithPassword(key, next.wrappingKey);
    yield* directory.update(entry.journalId, {
      passwordSlot: withNewSlot(slot, entry.passwordSlot),
    });
  }
  yield* auth.changeSecret(next.loginSecret);
  if (entry && key) yield* setPasswordSlot(directory, entry, key, next.wrappingKey);
  return next.wrappingKey;
});

/** Proof on this device that sync may start, for the journal on screen. */
export const devicePermit = Effect.gen(function* () {
  const { id, key, receipt } = yield* ActiveJournal;
  const stored = yield* receipt;
  if (!stored) return null;
  return yield* permitFromReceipt(id, key, stored).pipe(
    Effect.catchTag("InvalidReceipt", () => Effect.succeed(null)),
  );
});
