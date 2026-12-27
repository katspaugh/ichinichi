import type { JournalId, SyncPermit } from "@ichinichi/contracts";
import type { JournalKey, RecoveryKey, SyncReceipt } from "@ichinichi/crypto";
import type { Command, Machine, Step } from "@ichinichi/machine";
import type { JournalEntry } from "@ichinichi/remote-supabase";
import type { SyncState } from "@ichinichi/sync";
import { Redacted } from "effect";
import { PasswordsDiffer, type AccountError } from "./errors";
import { isInOrder } from "./indicator";
import type { Relation } from "./join";
import type { Account } from "./registry";

type Password = Redacted.Redacted<string>;
/** Made from the password that has just signed in. Wraps the journal key. */
type Secret = CryptoKey;

/** The account's journal, with its key and the proof that sync may start. */
export interface Ready {
  readonly journalId: JournalId;
  readonly key: JournalKey;
  readonly receipt: SyncReceipt;
  readonly permit: SyncPermit;
}

/** What the account holds, as far as this device can open it. */
export type Found =
  | { readonly _tag: "Ready"; readonly ready: Ready }
  /** There is a journal, but neither this device nor the password opens it. */
  | {
      readonly _tag: "Locked";
      readonly entry: JournalEntry;
      /** A newer app wrote the slot of the password. Only the recovery key is left here. */
      readonly isTooNew: boolean;
    }
  /** The key is there, but no proof that the recovery key was ever saved. */
  | { readonly _tag: "Unconfirmed"; readonly entry: JournalEntry; readonly key: JournalKey }
  | { readonly _tag: "Missing" };

/** A journal whose new recovery key the user has yet to type back. */
export interface Draft {
  readonly journalId: JournalId;
  readonly key: JournalKey;
  readonly recovery: RecoveryKey;
  readonly secret: Secret;
  /** The server has this journal already, and only its recovery key is replaced. */
  readonly isKnown: boolean;
}

export type SignInMode = "SignIn" | "SignUp";

type AskedRelation = Extract<Relation, { _tag: "Local" | "Foreign" }>;

/** Things to do while sync is set up. */
export type Task =
  /** `error` is something that went wrong before, such as an expired link. */
  | { readonly _tag: "Details"; readonly error: AccountError | null }
  | {
      readonly _tag: "ChangePassword";
      readonly isBusy: boolean;
      readonly error: AccountError | null;
    }
  | { readonly _tag: "PasswordChanged" };

export type Scene =
  | { readonly _tag: "Starting" }
  | {
      readonly _tag: "SignedOut";
      readonly mode: SignInMode;
      readonly email: string;
      readonly isBusy: boolean;
      readonly error: AccountError | null;
    }
  | { readonly _tag: "EmailSent"; readonly email: string; readonly purpose: "Confirm" | "Reset" }
  /** Has an account of the old app, whose notes are read. Chooses a password for the new one. */
  | {
      readonly _tag: "Returning";
      readonly email: string;
      readonly isBusy: boolean;
      readonly error: AccountError | null;
    }
  /** Signed in, but setting up sync stopped halfway and needs the password again. */
  | {
      readonly _tag: "PasswordNeeded";
      readonly account: Account;
      readonly isBusy: boolean;
      readonly error: AccountError | null;
    }
  /** Came by the link of a password reset. It is used only when a password is chosen. */
  | {
      readonly _tag: "NewPassword";
      readonly account: Account;
      readonly isBusy: boolean;
      readonly error: AccountError | null;
    }
  | {
      readonly _tag: "Finding";
      readonly account: Account;
      readonly secret: Secret | null;
      readonly error: AccountError | null;
    }
  | {
      readonly _tag: "Locked";
      readonly account: Account;
      readonly secret: Secret;
      readonly entry: JournalEntry;
      readonly isTooNew: boolean;
      /** The user has lost both keys and is asked whether to start anew. */
      readonly isGivingUp: boolean;
      readonly isBusy: boolean;
      readonly error: AccountError | null;
    }
  | { readonly _tag: "ShowKey"; readonly account: Account; readonly draft: Draft }
  | {
      readonly _tag: "TypeKey";
      readonly account: Account;
      readonly draft: Draft;
      readonly error: AccountError | null;
    }
  | {
      readonly _tag: "Storing";
      readonly account: Account;
      readonly draft: Draft;
      /** Sent again unchanged, or the server would take it for other keys. */
      readonly entry: JournalEntry;
      readonly error: AccountError | null;
    }
  | {
      readonly _tag: "Preparing";
      readonly account: Account;
      readonly ready: Ready;
      readonly error: AccountError | null;
    }
  | {
      readonly _tag: "Asking";
      readonly account: Account;
      readonly ready: Ready;
      readonly relation: AskedRelation;
    }
  | {
      readonly _tag: "Moving";
      readonly account: Account;
      readonly ready: Ready;
      readonly join: boolean;
      readonly error: AccountError | null;
    }
  | {
      readonly _tag: "SignOut";
      readonly account: Account;
      /** Where to go on if the user changes their mind. */
      readonly back: Scene;
      /** Notes that the server does not have. Null while they are counted. */
      readonly unsynced: number | null;
      /** False if the notes on screen are not the account's. Then they stay there. */
      readonly hidesNotes: boolean;
      readonly isBusy: boolean;
      readonly error: AccountError | null;
    }
  /** The page is about to be loaded again, with another journal. */
  | { readonly _tag: "Leaving" }
  | { readonly _tag: "Linked"; readonly account: Account; readonly task: Task | null };

export interface AccountState {
  readonly scene: Scene;
  /** Whether the scene is on screen. Closing it stops nothing that is running. */
  readonly isOpen: boolean;
  /** Null while no sync engine runs. */
  readonly sync: SyncState | null;
  /**
   * Notes and images of this account's other journals on this device that could not be
   * read. Null if that is unknown, because the storage failed.
   */
  readonly left: number | null | "Looking";
  /** Notes of the old app wait until the account has a journal to go into. */
  readonly bringsOld: boolean;
}

export type AccountEvent =
  /** `link`: came by a link from an email. */
  | {
      readonly _tag: "Started";
      readonly account: Account | null;
      /** This device may sync its journal without asking anyone. */
      readonly permit: SyncPermit | null;
      /** Whether the account is known to be signed in. */
      readonly hasSession: boolean;
      readonly link: { readonly purpose: "Reset" | "Confirm"; readonly account: Account } | null;
      readonly error: AccountError | null;
    }
  | { readonly _tag: "Opened" }
  | { readonly _tag: "Closed" }
  | { readonly _tag: "ModeChosen"; readonly mode: SignInMode }
  | { readonly _tag: "Submitted"; readonly email: string; readonly password: Password }
  /** The account is one of the old app, says the user. */
  | { readonly _tag: "OldAccountNamed"; readonly email: string; readonly password: Password }
  | { readonly _tag: "ResetAsked"; readonly email: string }
  | { readonly _tag: "KeySaved" }
  | { readonly _tag: "KeyAskedAgain" }
  /** The recovery key, typed back to confirm it or typed in to unlock. */
  | { readonly _tag: "KeyTyped"; readonly typed: string }
  /** The password from before an interrupted change. */
  | { readonly _tag: "OldPasswordTyped"; readonly password: Password }
  | { readonly _tag: "GivingUp"; readonly isGivingUp: boolean }
  | { readonly _tag: "NewJournalChosen" }
  | { readonly _tag: "Agreed" }
  | { readonly _tag: "Retry" }
  | { readonly _tag: "ChangePasswordAsked" }
  | {
      readonly _tag: "PasswordChosen";
      readonly password: Password;
      readonly again: Password;
      /** Not asked for after a reset, nor of somebody who comes from the old app. */
      readonly current: Password | null;
    }
  | { readonly _tag: "SignOutAsked" }
  | { readonly _tag: "SignOutConfirmed" }
  | { readonly _tag: "SyncClicked" }
  /** Another tab chose another journal, so this page shows the wrong one. */
  | { readonly _tag: "JournalChanged" }
  /** The page woke up, or is online again. */
  | { readonly _tag: "LookAgain" }
  // Answers of commands
  | { readonly _tag: "Authenticated"; readonly account: Account; readonly secret: Secret }
  /** The email and the password are those of an account of the old app. */
  | { readonly _tag: "OldAccountFound"; readonly email: string }
  | { readonly _tag: "EmailSent"; readonly email: string; readonly purpose: "Confirm" | "Reset" }
  | { readonly _tag: "Found"; readonly found: Found }
  /** The account has a newer journal than the one on screen. */
  | { readonly _tag: "FoundElsewhere" }
  | { readonly _tag: "Drafted"; readonly draft: Draft }
  | { readonly _tag: "Confirmed"; readonly entry: JournalEntry }
  | { readonly _tag: "Stored" }
  | { readonly _tag: "Prepared"; readonly relation: Relation }
  | { readonly _tag: "Moved" }
  | { readonly _tag: "PasswordChanged"; readonly secret: Secret }
  | { readonly _tag: "Counted"; readonly unsynced: number; readonly hidesNotes: boolean }
  | { readonly _tag: "SignedOut" }
  | { readonly _tag: "Failed"; readonly error: AccountError }
  | { readonly _tag: "SyncChanged"; readonly sync: SyncState }
  | { readonly _tag: "LeftBehind"; readonly count: number | null };

export type AccountCommand = Command &
  (
    | { readonly _tag: "Start" }
    | {
        readonly _tag: "Authenticate";
        readonly mode: SignInMode;
        readonly email: string;
        readonly password: Password;
        /** False where the account is known to be one of this app. */
        readonly mayBeOld: boolean;
      }
    /** Asks the old app's server, which gets the password itself. */
    | { readonly _tag: "FindOldAccount"; readonly email: string; readonly password: Password }
    /** Makes the account here. */
    | { readonly _tag: "MoveHere"; readonly email: string; readonly password: Password }
    | { readonly _tag: "BringOldNotes" }
    | { readonly _tag: "SendReset"; readonly email: string }
    | { readonly _tag: "Find"; readonly account: Account; readonly secret: Secret | null }
    /** Checks in the background whether the journal on screen is still the right one. */
    | { readonly _tag: "Look"; readonly account: Account }
    /** Checks in the background whether another tab has set up sync. */
    | { readonly _tag: "FindAgain"; readonly account: Account }
    | {
        readonly _tag: "Draft";
        readonly account: Account;
        readonly secret: Secret;
        /** Replace the recovery key of this one. Null: choose a journal to put into the account. */
        readonly known: { readonly journalId: JournalId; readonly key: JournalKey } | null;
      }
    | { readonly _tag: "Confirm"; readonly draft: Draft; readonly typed: string }
    | {
        readonly _tag: "Store";
        readonly account: Account;
        readonly draft: Draft;
        readonly entry: JournalEntry;
      }
    | {
        readonly _tag: "Unlock";
        readonly account: Account;
        readonly entry: JournalEntry;
        readonly secret: Secret;
        readonly by:
          | { readonly _tag: "RecoveryKey"; readonly typed: string }
          | { readonly _tag: "OldPassword"; readonly password: Password };
      }
    | { readonly _tag: "Prepare"; readonly account: Account; readonly ready: Ready }
    | {
        readonly _tag: "Move";
        readonly account: Account;
        readonly ready: Ready;
        readonly join: boolean;
      }
    | { readonly _tag: "Reload" }
    | { readonly _tag: "StartSync"; readonly permit: SyncPermit }
    | { readonly _tag: "SyncNow" }
    | {
        readonly _tag: "ChangePassword";
        readonly account: Account;
        readonly password: Password;
        /** Null: the link in the email takes its place. */
        readonly current: Password | null;
      }
    | { readonly _tag: "Count"; readonly account: Account }
    | { readonly _tag: "SignOut"; readonly account: Account }
  );

type Next = Step<AccountState, AccountCommand>;

const signedOut = (
  mode: SignInMode = "SignIn",
  email = "",
  error: AccountError | null = null,
): Scene => ({ _tag: "SignedOut", mode, email, isBusy: false, error });

export const machine: Machine<AccountState, AccountEvent, AccountCommand> = {
  initial: [
    { scene: { _tag: "Starting" }, isOpen: false, sync: null, left: "Looking", bringsOld: false },
    [{ _tag: "Start" }],
  ],
  transition: (state, event) => withOldNotes(...step(state, event)),
};

/** Copies the old notes as soon as there is a journal for them, or forgets about them. */
function withOldNotes(state: AccountState, commands: ReadonlyArray<AccountCommand> = []): Next {
  if (!state.bringsOld) return [state, commands];
  switch (state.scene._tag) {
    case "Linked":
      return [{ ...state, bringsOld: false }, [...commands, { _tag: "BringOldNotes" }]];
    case "SignedOut":
      return [{ ...state, bringsOld: false }, commands];
    default:
      return [state, commands];
  }
}

function step(state: AccountState, event: AccountEvent): Next {
  switch (event._tag) {
    case "SyncChanged":
      return [{ ...state, sync: event.sync }];
    case "LeftBehind":
      return [{ ...state, left: event.count }];
    case "Opened":
      return open(state);
    case "Closed":
      return close(state);
    case "SyncClicked":
      return clickSync(state);
    case "JournalChanged":
      if (state.scene._tag === "Leaving") return [state];
      return [{ ...state, scene: { _tag: "Leaving" } }, [{ _tag: "Reload" }]];
    default: {
      const [scene, commands] = play(state.scene, event);
      if (scene === state.scene) return [state, commands];
      const bringsOld = state.bringsOld || scene._tag === "Returning";
      return [{ ...state, scene, bringsOld, isOpen: staysOpen(state, scene, event) }, commands];
    }
  }
}

/** Opens by itself only for what the user has just asked for. */
function staysOpen(state: AccountState, scene: Scene, event: AccountEvent): boolean {
  if (event._tag === "Started") return event.link !== null || event.error !== null;
  if (scene._tag === "Linked") return scene.task !== null;
  // Asked for in the settings, where no dialog was open.
  if (event._tag === "SignOutAsked") return true;
  return state.isOpen;
}

function open(state: AccountState): Next {
  const { scene } = state;
  if (scene._tag === "Starting") return [state];
  // The browser has asked about unsaved text, and the user stayed.
  if (scene._tag === "Leaving") return [state, [{ _tag: "Reload" }]];
  if (scene._tag === "Linked" && state.sync?._tag === "SignedOut") {
    return [{ ...state, isOpen: true, scene: passwordNeeded(scene.account) }];
  }
  // With everything in order there is no dialog but the one about sync.
  if (scene._tag === "Linked" && !scene.task) {
    return [{ ...state, isOpen: true, scene: { ...scene, task: { _tag: "Details", error: null } } }];
  }
  return state.isOpen ? [state] : [{ ...state, isOpen: true }];
}

/** Syncs at once. Says more only if something keeps it from working. */
function clickSync(state: AccountState): Next {
  if (state.scene._tag !== "Linked" || state.sync?._tag === "SignedOut") return open(state);
  const isFine = isInOrder(state) || state.sync?._tag === "Pending";
  const [next] = isFine ? [state] : open(state);
  return [next, [{ _tag: "SyncNow", key: "sync-now" }]];
}

function close(state: AccountState): Next {
  const { scene } = state;
  switch (scene._tag) {
    case "Linked":
      // A password change goes on, and its outcome has to be seen.
      if (scene.task && "isBusy" in scene.task && scene.task.isBusy) return [state];
      return [{ ...state, isOpen: false, scene: { ...scene, task: null } }];
    case "SignedOut":
      if (scene.isBusy) return [{ ...state, isOpen: false }];
      return [{ ...state, isOpen: false, scene: signedOut() }];
    case "Returning":
      if (scene.isBusy) return [{ ...state, isOpen: false }];
      return [{ ...state, isOpen: false, scene: signedOut("SignIn", scene.email) }];
    case "EmailSent":
      return [{ ...state, isOpen: false, scene: signedOut("SignIn", scene.email) }];
    case "Locked":
      return [{ ...state, isOpen: false, scene: { ...scene, isGivingUp: false, error: null } }];
    // Whoever comes back should see the key again before typing it.
    case "TypeKey":
      return [
        { ...state, isOpen: false, scene: { _tag: "ShowKey", account: scene.account, draft: scene.draft } },
      ];
    case "SignOut":
      if (scene.isBusy) return [state];
      return [{ ...state, isOpen: false, scene: scene.back }];
    case "Moving":
      return scene.error ? [{ ...state, isOpen: false }] : [state];
    case "Leaving":
      return [state];
    default:
      return [{ ...state, isOpen: false }];
  }
}

const find = (account: Account, secret: Secret | null): Step<Scene, AccountCommand> => [
  { _tag: "Finding", account, secret, error: null },
  [{ _tag: "Find", account, secret }],
];

const prepare = (account: Account, ready: Ready): Step<Scene, AccountCommand> => [
  { _tag: "Preparing", account, ready, error: null },
  [{ _tag: "Prepare", account, ready }],
];

const move = (account: Account, ready: Ready, join: boolean): Step<Scene, AccountCommand> => [
  { _tag: "Moving", account, ready, join, error: null },
  [{ _tag: "Move", account, ready, join }],
];

const store = (account: Account, draft: Draft, entry: JournalEntry): Step<Scene, AccountCommand> => [
  { _tag: "Storing", account, draft, entry, error: null },
  [{ _tag: "Store", account, draft, entry }],
];

type SceneEvent = Exclude<
  AccountEvent,
  { _tag: "SyncChanged" | "LeftBehind" | "Opened" | "Closed" | "SyncClicked" | "JournalChanged" }
>;

const isBusy = (scene: Scene) =>
  ("isBusy" in scene && scene.isBusy) ||
  (scene._tag === "Linked" && scene.task?._tag === "ChangePassword" && scene.task.isBusy) ||
  // These wait for an answer unless something has failed.
  (["Finding", "Storing", "Preparing", "Moving"].includes(scene._tag) &&
    "error" in scene &&
    !scene.error);

function play(scene: Scene, event: SceneEvent): Step<Scene, AccountCommand> {
  if (event._tag === "SignOutAsked") {
    if (!("account" in scene) || isBusy(scene)) return [scene];
    if (scene._tag === "SignOut") {
      // Asked again, because the notes could not be counted.
      if (scene.unsynced !== null || !scene.error) return [scene];
      return [{ ...scene, error: null }, [{ _tag: "Count", key: "count", account: scene.account }]];
    }
    return [
      {
        _tag: "SignOut",
        account: scene.account,
        back: scene._tag === "Linked" ? { ...scene, task: null } : scene,
        unsynced: null,
        hidesNotes: true,
        isBusy: false,
        error: null,
      },
      [{ _tag: "Count", key: "count", account: scene.account }],
    ];
  }
  switch (scene._tag) {
    case "Starting":
      return event._tag === "Started" ? begin(event) : [scene];

    case "SignedOut":
      switch (event._tag) {
        case "ModeChosen":
          return scene.isBusy ? [scene] : [signedOut(event.mode, scene.email)];
        case "Submitted": {
          if (scene.isBusy) return [scene];
          const { email, password } = event;
          return [
            { ...scene, email, isBusy: true, error: null },
            [{ _tag: "Authenticate", mode: scene.mode, email, password, mayBeOld: true }],
          ];
        }
        case "OldAccountNamed": {
          if (scene.isBusy || scene.mode !== "SignIn") return [scene];
          const { email, password } = event;
          return [
            { ...scene, email, isBusy: true, error: null },
            [{ _tag: "FindOldAccount", email, password }],
          ];
        }
        case "OldAccountFound":
          return [{ _tag: "Returning", email: event.email, isBusy: false, error: null }];
        case "ResetAsked":
          return askReset(scene, event.email);
        case "Authenticated":
          return find(event.account, event.secret);
        case "EmailSent":
          return [event];
        case "Failed":
          return [{ ...scene, isBusy: false, error: event.error }];
        // Another tab may have signed in.
        case "LookAgain":
          return scene.isBusy ? [scene] : [scene, [{ _tag: "Start", key: "start" }]];
        case "Started":
          return scene.isBusy || !(event.account || event.link) ? [scene] : begin(event);
        default:
          return [scene];
      }

    case "EmailSent":
      return event._tag === "ModeChosen" ? [signedOut(event.mode, scene.email)] : [scene];

    case "Returning":
      switch (event._tag) {
        case "PasswordChosen": {
          const { email } = scene;
          const { password } = event;
          return choosePassword(scene, event, { _tag: "MoveHere", email, password });
        }
        case "Authenticated":
          return find(event.account, event.secret);
        case "EmailSent":
          return [event];
        case "Failed":
          return event.error._tag === "AlreadyMoved"
            ? [signedOut("SignIn", scene.email, event.error)]
            : [{ ...scene, isBusy: false, error: event.error }];
        default:
          return [scene];
      }

    case "PasswordNeeded":
      switch (event._tag) {
        case "Submitted": {
          if (scene.isBusy) return [scene];
          const { password } = event;
          const { email } = scene.account;
          return [
            { ...scene, isBusy: true, error: null },
            [{ _tag: "Authenticate", mode: "SignIn", email, password, mayBeOld: false }],
          ];
        }
        case "ResetAsked":
          return askReset(scene, scene.account.email);
        case "Authenticated":
          return find(event.account, event.secret);
        case "EmailSent":
          return [event];
        case "Failed":
          return [{ ...scene, isBusy: false, error: event.error }];
        // Another tab may have finished it. Meanwhile somebody may be typing here.
        case "LookAgain":
          return scene.isBusy
            ? [scene]
            : [scene, [{ _tag: "FindAgain", key: "find-again", account: scene.account }]];
        case "Found":
          return scene.isBusy || event.found._tag !== "Ready"
            ? [scene]
            : prepare(scene.account, event.found.ready);
        default:
          return [scene];
      }

    case "NewPassword":
      switch (event._tag) {
        case "PasswordChosen":
          return choosePassword(scene, event, {
            _tag: "ChangePassword",
            account: scene.account,
            password: event.password,
            current: null,
          });
        case "PasswordChanged":
          return find(scene.account, event.secret);
        case "Failed":
          // From there a new link can be asked for.
          return event.error._tag === "LinkExpired"
            ? [passwordNeeded(scene.account, event.error)]
            : [{ ...scene, isBusy: false, error: event.error }];
        default:
          return [scene];
      }

    case "Finding":
      switch (event._tag) {
        case "Found":
          return met(scene.account, scene.secret, event.found);
        case "Drafted":
          return [{ _tag: "ShowKey", account: scene.account, draft: event.draft }];
        case "Failed":
          return event.error._tag === "Unauthorized"
            ? [passwordNeeded(scene.account, event.error)]
            : [{ ...scene, error: event.error }];
        case "Retry":
        case "LookAgain":
          return scene.error ? find(scene.account, scene.secret) : [scene];
        default:
          return [scene];
      }

    case "Locked":
      return unlock(scene, event);

    case "ShowKey":
      return event._tag === "KeySaved"
        ? [{ _tag: "TypeKey", account: scene.account, draft: scene.draft, error: null }]
        : [scene];

    case "TypeKey":
      switch (event._tag) {
        case "KeyAskedAgain":
          return [{ _tag: "ShowKey", account: scene.account, draft: scene.draft }];
        case "KeyTyped":
          return [scene, [{ _tag: "Confirm", key: "confirm", draft: scene.draft, typed: event.typed }]];
        case "Confirmed":
          return store(scene.account, scene.draft, event.entry);
        case "Failed":
          return [{ ...scene, error: event.error }];
        default:
          return [scene];
      }

    case "Storing":
      switch (event._tag) {
        // Asks the server what it has now: another device may have been faster.
        case "Stored":
          return find(scene.account, scene.draft.secret);
        case "Failed":
          return [{ ...scene, error: event.error }];
        case "Retry":
          return scene.error ? store(scene.account, scene.draft, scene.entry) : [scene];
        default:
          return [scene];
      }

    case "Preparing":
      switch (event._tag) {
        case "Prepared":
          return prepared(scene.account, scene.ready, event.relation);
        case "Failed":
          return [{ ...scene, error: event.error }];
        case "Retry":
          return scene.error ? prepare(scene.account, scene.ready) : [scene];
        default:
          return [scene];
      }

    case "Asking":
      switch (event._tag) {
        case "Agreed":
          return move(scene.account, scene.ready, scene.relation._tag === "Local");
        default:
          return [scene];
      }

    case "Moving":
      switch (event._tag) {
        case "Moved":
          return [{ _tag: "Leaving" }, [{ _tag: "Reload" }]];
        case "Failed":
          return [{ ...scene, error: event.error }];
        case "Retry":
          // Looks at the notes on screen again, which may be somebody else's by now.
          return scene.error ? prepare(scene.account, scene.ready) : [scene];
        default:
          return [scene];
      }

    case "SignOut":
      switch (event._tag) {
        case "Counted":
          return [{ ...scene, unsynced: event.unsynced, hidesNotes: event.hidesNotes }];
        case "SignOutConfirmed":
          // Only once the user has seen what is not synced.
          if (scene.isBusy || scene.unsynced === null) return [scene];
          return [
            { ...scene, isBusy: true, error: null },
            [{ _tag: "SignOut", account: scene.account }],
          ];
        case "SignedOut":
          return [{ _tag: "Leaving" }, [{ _tag: "Reload" }]];
        case "Failed":
          return [{ ...scene, isBusy: false, error: event.error }];
        default:
          return [scene];
      }

    case "Leaving":
      return [scene];

    case "Linked":
      return linked(scene, event);
  }
}

const passwordNeeded = (account: Account, error: AccountError | null = null): Scene => ({
  _tag: "PasswordNeeded",
  account,
  isBusy: false,
  error,
});

function begin({
  account,
  permit,
  hasSession,
  link,
  error,
}: Extract<AccountEvent, { _tag: "Started" }>): Step<Scene, AccountCommand> {
  const start: ReadonlyArray<AccountCommand> = permit ? [{ _tag: "StartSync", key: "engine", permit }] : [];
  if (link?.purpose === "Reset") {
    return [{ _tag: "NewPassword", account: link.account, isBusy: false, error: null }, start];
  }
  if (!account) return [signedOut("SignIn", link?.account.email, error)];
  if (permit) {
    // Works offline. Meanwhile, look whether the account has moved on to another journal.
    const look: ReadonlyArray<AccountCommand> = hasSession ? [{ _tag: "Look", key: "look", account }] : [];
    const task: Task | null = error && { _tag: "Details", error };
    return [{ _tag: "Linked", account, task }, [...start, ...look]];
  }
  return hasSession ? find(account, null) : [signedOut("SignIn", account.email, error)];
}

function askReset(
  scene: Extract<Scene, { _tag: "SignedOut" | "PasswordNeeded" }>,
  email: string,
): Step<Scene, AccountCommand> {
  if (scene.isBusy || !email) return [scene];
  return [{ ...scene, isBusy: true, error: null }, [{ _tag: "SendReset", email }]];
}

/** What to do with what the account holds. */
function met(account: Account, secret: Secret | null, found: Found): Step<Scene, AccountCommand> {
  if (found._tag === "Ready") return prepare(account, found.ready);
  // All else needs the password, to wrap a key with it.
  if (!secret) return [passwordNeeded(account)];
  switch (found._tag) {
    case "Locked":
      return [
        {
          _tag: "Locked",
          account,
          secret,
          entry: found.entry,
          isTooNew: found.isTooNew,
          isGivingUp: false,
          isBusy: false,
          error: null,
        },
      ];
    case "Unconfirmed": {
      const known = { journalId: found.entry.journalId, key: found.key };
      return draft(account, secret, known);
    }
    case "Missing":
      return draft(account, secret, null);
  }
}

/** Shown as looking for the notes, which takes no noticeable time. */
const draft = (
  account: Account,
  secret: Secret,
  known: { readonly journalId: JournalId; readonly key: JournalKey } | null,
): Step<Scene, AccountCommand> => [
  { _tag: "Finding", account, secret, error: null },
  [{ _tag: "Draft", account, secret, known }],
];

function unlock(
  scene: Extract<Scene, { _tag: "Locked" }>,
  event: SceneEvent,
): Step<Scene, AccountCommand> {
  const { account, entry, secret } = scene;
  switch (event._tag) {
    case "KeyTyped":
    case "OldPasswordTyped": {
      if (scene.isBusy) return [scene];
      const by =
        event._tag === "KeyTyped"
          ? ({ _tag: "RecoveryKey", typed: event.typed } as const)
          : ({ _tag: "OldPassword", password: event.password } as const);
      return [
        { ...scene, isBusy: true, error: null },
        [{ _tag: "Unlock", account, entry, secret, by }],
      ];
    }
    case "Found":
      return met(account, secret, event.found);
    case "GivingUp":
      // An update opens the notes, so nobody has to give them up.
      return scene.isBusy || scene.isTooNew ? [scene] : [{ ...scene, isGivingUp: event.isGivingUp, error: null }];
    case "NewJournalChosen":
      return scene.isGivingUp && !scene.isBusy ? draft(account, secret, null) : [scene];
    case "Failed":
      return [{ ...scene, isBusy: false, error: event.error }];
    default:
      return [scene];
  }
}

function prepared(
  account: Account,
  ready: Ready,
  relation: Relation,
): Step<Scene, AccountCommand> {
  switch (relation._tag) {
    case "Same":
      return [
        { _tag: "Linked", account, task: null },
        [{ _tag: "StartSync", key: "engine", permit: ready.permit }],
      ];
    // Joined all the same: something may be written in it at this very moment.
    case "Empty":
    case "Older":
      return move(account, ready, true);
    default:
      return [{ _tag: "Asking", account, ready, relation }];
  }
}

function choosePassword<S extends { readonly isBusy: boolean; readonly error: AccountError | null }>(
  form: S,
  { password, again }: Extract<AccountEvent, { _tag: "PasswordChosen" }>,
  command: AccountCommand,
): Step<S, AccountCommand> {
  if (form.isBusy) return [form];
  if (Redacted.value(password) !== Redacted.value(again)) return [{ ...form, error: new PasswordsDiffer() }];
  return [{ ...form, isBusy: true, error: null }, [command]];
}

function linked(
  scene: Extract<Scene, { _tag: "Linked" }>,
  event: SceneEvent,
): Step<Scene, AccountCommand> {
  const { account, task } = scene;
  const show = (next: Task | null): Scene => ({ ...scene, task: next });
  switch (event._tag) {
    case "LookAgain":
      return [scene, [{ _tag: "Look", key: "look", account }]];
    case "FoundElsewhere":
      return task ? [scene] : find(account, null);
    case "ChangePasswordAsked":
      return task && "isBusy" in task && task.isBusy
        ? [scene]
        : [show({ _tag: "ChangePassword", isBusy: false, error: null })];
    case "PasswordChosen": {
      if (task?._tag !== "ChangePassword") return [scene];
      const { password, current } = event;
      const [next, commands] = choosePassword(task, event, {
        _tag: "ChangePassword",
        account,
        password,
        current,
      });
      return [show(next), commands];
    }
    case "PasswordChanged":
      return task?._tag === "ChangePassword" ? [show({ _tag: "PasswordChanged" })] : [scene];
    case "Failed":
      if (!task || !("isBusy" in task)) return [scene];
      return [show({ ...task, isBusy: false, error: event.error })];
    default:
      return [scene];
  }
}
