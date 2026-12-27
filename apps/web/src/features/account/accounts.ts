import { BlobStore, RecordStore, RemoteJournal, type SyncPermit } from "@ichinichi/contracts";
import { Journal } from "@ichinichi/journal";
import { spawn, type Actor } from "@ichinichi/machine";
import { layer as engineLayer, SyncEngine, SyncLock } from "@ichinichi/sync";
import { Context, Effect, Layer, Schedule, Scope, Stream, SubscriptionRef, type Redacted } from "effect";
import { crashed } from "../../platform/crashed";
import { RemoteImages } from "../../platform/remoteImages";
import {
  changePassword,
  confirmDraft,
  currentEntry,
  devicePermit,
  findJournal,
  makeDraft,
  storeDraft,
  unlock,
} from "./accountKeys";
import {
  AlreadyMoved,
  LinkExpired,
  LinkForOther,
  NotStored,
  PasswordReused,
  UnknownToOld,
  WrongCredentials,
  type AccountError,
} from "./errors";
import { catchUp, countUnsynced, moveTo, relate } from "./join";
import { ActiveJournal, buildApart, DeviceJournals, toReceipt } from "./journals";
import {
  machine,
  type AccountCommand,
  type AccountEvent,
  type AccountState,
  type Ready,
} from "./machine";
import { OldAccounts } from "./oldAccounts";
import { Page } from "./page";
import { Passwords } from "./passwords";
import { claim, DeviceRegistry, infoOf, type Account } from "./registry";
import { asAccount, Server } from "./server";

/** The account of this device. */
export class Accounts extends Context.Service<Accounts, Actor<AccountState, AccountEvent>>()(
  "@ichinichi/web/Accounts",
) {}

type Needs =
  | ActiveJournal
  | DeviceJournals
  | DeviceRegistry
  | Journal
  | OldAccounts
  | Page
  | Passwords
  | RemoteImages
  | Server
  | SyncLock;

/** How long signing out waits for a last sync. */
const LAST_SYNC = "5 seconds";
const RECONNECT = Schedule.spaced("30 seconds");

/** The sync engine of the journal on screen. There is at most one, until the page goes. */
const makeSync = Effect.fnUntraced(function* (send: (event: AccountEvent) => Effect.Effect<void>) {
  const scope = yield* Effect.scope;
  const active = yield* ActiveJournal;
  const images = yield* RemoteImages;
  const lock = yield* SyncLock;
  const server = yield* Server;
  let engine: SyncEngine["Service"] | null = null;

  const start = Effect.fnUntraced(function* (permit: SyncPermit) {
    // It would send these notes into another journal.
    if (permit.journalId !== active.id) return yield* Effect.die(new Error("Wrong permit"));
    if (engine) return yield* engine.syncNow;
    const { remote } = yield* server.connect.pipe(
      Effect.tapError(() => send({ _tag: "SyncChanged", sync: { _tag: "Waiting", failures: 1 } })),
      Effect.retry(RECONNECT),
      Effect.orDie,
    );
    yield* Effect.gen(function* () {
      const context = yield* buildApart(
        engineLayer(permit).pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.succeed(RecordStore, active.records),
              Layer.succeed(BlobStore, active.blobs),
              Layer.succeed(RemoteJournal, remote),
              Layer.succeed(SyncLock, lock),
            ),
          ),
        ),
      );
      engine = Context.get(context, SyncEngine);
      yield* images.provideWhileOpen((id) => remote.getBlob(active.id, id));
      yield* SubscriptionRef.changes(engine.status).pipe(
        Stream.runForEach((sync) => send({ _tag: "SyncChanged", sync })),
        Effect.forkScoped,
      );
    }).pipe(Scope.provide(scope), Effect.uninterruptible);
  });

  const now = Effect.suspend(() => engine?.syncNow ?? Effect.void);
  /** Does not wait for a pause in typing. */
  const hurry = Effect.gen(function* () {
    if (!engine) return;
    const sync = yield* SubscriptionRef.get(engine.status);
    const isWaiting = sync._tag === "Syncing" ? sync.next === "LocalChange" : sync._tag === "Pending";
    if (isWaiting) yield* now;
  });
  return { start, now, hurry };
});

const make = Effect.gen(function* () {
  const active = yield* ActiveJournal;
  const journals = yield* DeviceJournals;
  const notes = yield* Journal;
  const old = yield* OldAccounts;
  const page = yield* Page;
  const passwords = yield* Passwords;
  const registry = yield* DeviceRegistry;
  const server = yield* Server;
  const services = yield* Effect.context<Needs>();
  let actor: Actor<AccountState, AccountEvent> | null = null;
  const send = (event: AccountEvent) => Effect.suspend(() => actor?.send(event) ?? Effect.void);
  const sync = yield* makeSync(send);

  /** Until it has been used. It works once. */
  let { link } = page;
  const connectAs = (account: Account) =>
    Effect.map(server.connect, (connection) => asAccount(connection, account));

  const start = Effect.gen(function* () {
    const { account: owner } = infoOf(yield* registry.read, active.id);
    const session = yield* server.connect.pipe(
      Effect.flatMap(({ auth }) => auth.current),
      // Without a connection sync can still wait for one, if it has been set up here.
      Effect.catch(() => Effect.succeed(null)),
    );
    const account = session ?? owner;
    const isOurs = owner !== null && owner.id === account?.id;
    const opened = link;
    let error: AccountError | null = null;
    if (opened?._tag === "Expired") error = new LinkExpired();
    else if (opened && account && account.id !== opened.account.id) error = new LinkForOther();
    // Only a reset still needs it. A confirmed email goes on with the password.
    if (error || (opened?._tag === "Session" && opened.purpose === "Confirm")) link = null;
    return {
      _tag: "Started",
      account,
      permit: isOurs ? yield* devicePermit : null,
      hasSession: session !== null,
      link: opened?._tag === "Session" && !error ? opened : null,
      error,
    } satisfies AccountEvent;
  });

  /** Signs in with the link, now that the user has seen for which account it is. */
  const openLink = Effect.gen(function* () {
    const { auth } = yield* server.connect;
    // An earlier try got this far.
    if (link?._tag !== "Session") return;
    yield* auth.openLink(link).pipe(
      // Only without an answer is there a point in using it again.
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (error._tag !== "Offline") link = null;
        }),
      ),
    );
    link = null;
  });

  /** The old server gets the password as it is typed, so only if that is likely to be right. */
  const isLikelyOld = Effect.gen(function* () {
    if (!(yield* old.wereUsedHere)) return false;
    // Whoever has moved may mistype the new password, which must stay here.
    const { journals } = yield* registry.read;
    return journals.every(({ account }) => account === null);
  });

  const findOldAccount = (email: string, password: Redacted.Redacted<string>) =>
    Effect.as(old.signIn(email, password), { _tag: "OldAccountFound", email } as const);

  /** For every password that somebody chooses. */
  const checkNew = Effect.fnUntraced(function* (email: string, password: Redacted.Redacted<string>) {
    if (old.isKnown(password)) return yield* new PasswordReused();
    yield* passwords.check(password, email);
  });

  const moveHere = Effect.fnUntraced(function* (
    email: string,
    password: Redacted.Redacted<string>,
  ): Effect.fn.Return<AccountEvent, AccountError> {
    yield* checkNew(email, password);
    const { loginSecret, wrappingKey } = yield* passwords.derive(email, password);
    const { auth } = yield* server.connect;
    const account = yield* auth.signUp(email, loginSecret).pipe(
      // An earlier try may have got this far, with the same password.
      Effect.catchTag("AccountExists", () => auth.signIn(email, loginSecret)),
      Effect.catchTag("WrongCredentials", () => Effect.fail(new AlreadyMoved())),
    );
    return account
      ? { _tag: "Authenticated", account, secret: wrappingKey }
      : { _tag: "EmailSent", email, purpose: "Confirm" };
  });

  const authenticate = Effect.fnUntraced(function* ({
    mode,
    email,
    password,
    mayBeOld,
  }: Extract<AccountCommand, { _tag: "Authenticate" }>): Effect.fn.Return<
    AccountEvent,
    AccountError
  > {
    if (mode === "SignUp") yield* checkNew(email, password);
    const { loginSecret, wrappingKey } = yield* passwords.derive(email, password);
    const { auth } = yield* server.connect;
    if (mode === "SignIn") {
      const known = yield* auth.signIn(email, loginSecret).pipe(
        Effect.catchTag("WrongCredentials", (error) =>
          mayBeOld ? Effect.succeed(null) : Effect.fail(error),
        ),
      );
      if (known) return { _tag: "Authenticated", account: known, secret: wrappingKey };
      if (!(yield* isLikelyOld)) return yield* new WrongCredentials();
      return yield* findOldAccount(email, password).pipe(
        Effect.mapError(({ _tag }) =>
          // Nobody has asked for the old server, so nothing is said of it if it does not answer.
          _tag === "WrongCredentials" ? new UnknownToOld() : new WrongCredentials(),
        ),
      );
    }
    const account = yield* auth.signUp(email, loginSecret);
    return account
      ? { _tag: "Authenticated", account, secret: wrappingKey }
      : { _tag: "EmailSent", email, purpose: "Confirm" };
  });

  /** Puts the account's journal on this device. The one on screen stays as it is. */
  const prepare = Effect.fnUntraced(function* (account: Account, ready: Ready) {
    const { journalId, key, receipt } = ready;
    yield* claim(journalId, account);
    if (journalId === active.id) yield* active.keys.saveReceipt(toReceipt(receipt));
    else yield* Effect.scoped(journals.create(journalId, key, receipt));
    return yield* relate(active, journalId, account);
  });

  /** Text that is still in an editor would stay behind. */
  const settle = Effect.flatMap(page.settled, (isStored) =>
    isStored ? Effect.void : Effect.fail(new NotStored()),
  );

  const move = (account: Account, { journalId }: Ready, join: boolean) =>
    Effect.scoped(
      Effect.gen(function* () {
        const target = yield* journals.open(journalId);
        if (!target) return yield* Effect.die(new Error("The journal is not on this device"));
        yield* settle;
        yield* moveTo(active, target, account, join);
      }),
    );

  /** The notes stay on this device, and come back when the account does. */
  const signOut = Effect.fnUntraced(function* (account: Account) {
    yield* settle;
    const { auth } = yield* server.connect;
    yield* auth.signOut;
    // Notes that are not the account's stay on screen.
    yield* registry.change((now) =>
      now.active === active.id && infoOf(now, active.id).account?.id === account.id
        ? { ...now, active: null }
        : now,
    );
  });

  const count = Effect.fnUntraced(function* (account: Account) {
    const hidesNotes = infoOf(yield* registry.read, active.id).account?.id === account.id;
    // Other notes stay on screen, so there is nothing to warn of.
    if (!hidesNotes) return { _tag: "Counted", unsynced: 0, hidesNotes } as const;
    yield* settle;
    yield* Effect.timeoutOption(sync.now, LAST_SYNC);
    return { _tag: "Counted", unsynced: yield* countUnsynced(active), hidesNotes } as const;
  });

  const run = (
    command: AccountCommand,
  ): Effect.Effect<AccountEvent | void, AccountError, Needs> => {
    switch (command._tag) {
      case "Start":
        return start;
      case "Authenticate":
        return authenticate(command);
      case "FindOldAccount":
        return findOldAccount(command.email, command.password).pipe(
          Effect.catchTag("WrongCredentials", () => Effect.fail(new UnknownToOld())),
        );
      case "MoveHere":
        return moveHere(command.email, command.password);
      case "BringOldNotes":
        return old.bring;
      case "SendReset":
        return Effect.flatMap(server.connect, ({ auth }) => auth.sendReset(command.email)).pipe(
          Effect.as({ _tag: "EmailSent", email: command.email, purpose: "Reset" } as const),
        );
      case "Find":
        return connectAs(command.account).pipe(
          Effect.flatMap(({ directory }) =>
            findJournal(directory, command.account, command.secret),
          ),
          Effect.map((found) => ({ _tag: "Found", found }) as const),
        );
      case "Look":
        return connectAs(command.account).pipe(
          Effect.flatMap(({ directory }) => currentEntry(directory)),
          Effect.map((entry) =>
            entry && entry.journalId !== active.id ? ({ _tag: "FoundElsewhere" } as const) : undefined,
          ),
          // Only a look. The next one may work.
          Effect.catch(() => Effect.void),
        );
      case "FindAgain":
        return connectAs(command.account).pipe(
          Effect.flatMap(({ directory }) => findJournal(directory, command.account, null)),
          Effect.map((found) =>
            found._tag === "Ready" ? ({ _tag: "Found", found } as const) : undefined,
          ),
          // Nobody has asked for it, so nothing may be said about it either.
          Effect.catch(() => Effect.void),
        );
      case "Draft":
        return Effect.map(
          makeDraft(command.account, command.secret, command.known),
          (draft) => ({ _tag: "Drafted", draft }) as const,
        );
      case "Confirm":
        return Effect.map(
          confirmDraft(command.draft, command.typed),
          (entry) => ({ _tag: "Confirmed", entry }) as const,
        );
      case "Store":
        return connectAs(command.account).pipe(
          Effect.flatMap(({ directory }) =>
            storeDraft(directory, command.account, command.draft, command.entry),
          ),
          Effect.as({ _tag: "Stored" } as const),
        );
      case "Unlock":
        return connectAs(command.account).pipe(
          Effect.flatMap(({ directory }) =>
            unlock(directory, command.account, command.entry, command.secret, command.by),
          ),
          Effect.map((found) => ({ _tag: "Found", found }) as const),
        );
      case "Prepare":
        return Effect.map(
          prepare(command.account, command.ready),
          (relation) => ({ _tag: "Prepared", relation }) as const,
        );
      case "Move":
        return Effect.as(move(command.account, command.ready, command.join), {
          _tag: "Moved",
        } as const);
      case "Reload":
        // Another tab may have moved on while something was typed in this one.
        return page.reload;
      case "StartSync":
        return sync.start(command.permit);
      case "SyncNow":
        return sync.now;
      case "ChangePassword":
        return checkNew(command.account.email, command.password).pipe(
          Effect.andThen(command.current ? Effect.void : openLink),
          Effect.andThen(connectAs(command.account)),
          Effect.flatMap((connection) =>
            changePassword(connection, command.account, command.password, command.current),
          ),
          Effect.map((secret) => ({ _tag: "PasswordChanged", secret }) as const),
        );
      case "Count":
        return count(command.account);
      case "SignOut":
        return Effect.as(signOut(command.account), { _tag: "SignedOut" } as const);
    }
  };

  /** Another tab may have signed in or out while this one was asleep. */
  const checkJournal = registry.read.pipe(
    Effect.flatMap((now) =>
      now.active === active.id ? Effect.void : send({ _tag: "JournalChanged" }),
    ),
    // The app itself reports a storage that fails.
    Effect.ignore,
  );

  actor = yield* spawn(machine, {
    run: (command) =>
      run(command).pipe(
        Effect.catch((error) => Effect.succeed<AccountEvent>({ _tag: "Failed", error })),
        Effect.provideContext(services),
        // Only the name: the command itself holds secrets.
        Effect.tapCause((cause) => Effect.logError("Account crashed", command._tag, cause)),
      ),
    onCrash: ({ _tag }, cause): AccountEvent => {
      const error = crashed(cause);
      switch (_tag) {
        case "Start":
          return { _tag: "Started", account: null, permit: null, hasSession: false, link: null, error };
        case "StartSync":
          return {
            _tag: "SyncChanged",
            sync: { _tag: "Idle", problems: [{ _tag: "Crashed" }], unsynced: 0 },
          };
        default:
          return { _tag: "Failed", error };
      }
    },
  });

  yield* registry.changes.pipe(Stream.runForEach(() => checkJournal), Effect.forkScoped);
  yield* page.wakes.pipe(
    Stream.runForEach(() =>
      Effect.all([checkJournal, send({ _tag: "LookAgain" }), Effect.forkChild(sync.now)]),
    ),
    Effect.forkScoped,
  );
  yield* page.hides.pipe(
    Stream.runForEach(() => Effect.andThen(page.settled, sync.hurry)),
    Effect.forkScoped,
  );
  yield* catchUp(active, notes).pipe(
    Effect.tapCause((cause) => Effect.logError("Older notes were not copied", cause)),
    Effect.catchCause(() => Effect.succeed(null)),
    Effect.flatMap((count) => send({ _tag: "LeftBehind", count })),
    Effect.forkScoped,
  );
  return actor;
});

export const layer: Layer.Layer<Accounts, never, Needs> = Layer.effect(Accounts, make);
