import { Offline, Rejected, Unauthorized, type JournalId } from "@ichinichi/contracts";
import { PasswordTooShort } from "@ichinichi/crypto";
import { Journal, layer as journalLayer } from "@ichinichi/journal";
import type { JournalDirectory, JournalEntry } from "@ichinichi/remote-supabase";
import { unsharedLock } from "@ichinichi/sync";
import { makeMemoryServer } from "@ichinichi/testing";
import { Context, Deferred, Effect, Equal, Layer, Redacted, Stream, SubscriptionRef, type Scope } from "effect";
import { Accounts, layer as accountsLayer } from "../../../src/features/account/accounts";
import type { Auth } from "../../../src/features/account/auth";
import {
  AccountExists,
  LinkExpired,
  LinkForOther,
  WrongCredentials,
} from "../../../src/features/account/errors";
import { ActiveJournal, activeJournalLayer } from "../../../src/features/account/journals";
import type { EmailLink } from "../../../src/features/account/link";
import type { AccountEvent, AccountState, Scene } from "../../../src/features/account/machine";
import { OldAccounts } from "../../../src/features/account/oldAccounts";
import { Page } from "../../../src/features/account/page";
import { Passwords } from "../../../src/features/account/passwords";
import type { Account } from "../../../src/features/account/registry";
import { Server } from "../../../src/features/account/server";
import { RemoteImages } from "../../../src/platform/remoteImages";
import { day, makeDevice, p } from "./device";

/** Stands in for the browser being killed. */
class Killed {
  readonly _tag = "Killed";
}

interface User {
  readonly account: Account;
  secret: string;
  entries: JournalEntry[];
}

/** The accounts and journals of a server, and the ways in which it can fail. */
export const makeCloud = Effect.gen(function* () {
  const memory = yield* makeMemoryServer;
  const users = new Map<string, User>();
  let online = true;
  let requestsLeft = Infinity;
  let requests = 0;

  /**
   * A request that changes something. `requestsLeft` ends the app just after that many,
   * when the server has done its part but the app has not heard of it.
   */
  const change = <A, E>(work: () => Effect.Effect<A, E>): Effect.Effect<A, E | Offline> =>
    Effect.suspend((): Effect.Effect<A, E | Offline> => {
      if (!online) return Effect.fail(new Offline());
      if (requestsLeft <= 0) return Effect.die(new Killed());
      return Effect.tap(work(), () => {
        requests++;
        return --requestsLeft === 0 ? Effect.die(new Killed()) : Effect.void;
      });
    });
  const look = <A, E>(work: () => Effect.Effect<A, E>): Effect.Effect<A, E | Offline> =>
    Effect.suspend((): Effect.Effect<A, E | Offline> =>
      online ? work() : Effect.fail(new Offline()),
    );
  const byId = (id: string) => [...users.values()].find(({ account }) => account.id === id);

  /** The server as one browser profile sees it. */
  const connect = (profile: { session: Account | null }) => {
    const user = () => {
      const found = profile.session && byId(profile.session.id);
      return found ? Effect.succeed(found) : Effect.fail(new Unauthorized());
    };
    const auth: Auth = {
      current: Effect.sync(() => profile.session),
      signIn: (email, secret) =>
        look(() => {
          const known = users.get(email);
          if (known?.secret !== Redacted.value(secret)) return Effect.fail(new WrongCredentials());
          return Effect.sync(() => (profile.session = known.account));
        }),
      signUp: (email, secret) =>
        change(() => {
          if (users.has(email)) return Effect.fail(new AccountExists());
          const account = { id: `user-${users.size + 1}`, email };
          users.set(email, { account, secret: Redacted.value(secret), entries: [] });
          return Effect.sync(() => (profile.session = account));
        }),
      sendReset: () => look(() => Effect.void),
      openLink: ({ account, accessToken }) =>
        look((): Effect.Effect<void, LinkExpired | LinkForOther> => {
          const known = byId(Redacted.value(accessToken));
          if (!known) return Effect.fail(new LinkExpired());
          if (known.account.id !== account.id) return Effect.fail(new LinkForOther());
          return Effect.sync(() => void (profile.session = known.account));
        }),
      changeSecret: (secret) =>
        change(() => Effect.map(user(), (found) => void (found.secret = Redacted.value(secret)))),
      signOut: Effect.sync(() => void (profile.session = null)),
    };
    const directory: JournalDirectory["Service"] = {
      list: look(() => Effect.map(user(), ({ entries }) => [...entries])),
      create: (entry) =>
        change(() =>
          Effect.flatMap(user(), ({ entries }) => {
            const known = entries.find(({ journalId }) => journalId === entry.journalId);
            if (!known) return Effect.sync(() => void entries.push(entry));
            return Equal.equals(known, entry)
              ? Effect.void
              : Effect.fail(new Rejected({ message: "This journal already has other keys" }));
          }),
        ),
      update: (id, changes) =>
        change(() =>
          Effect.map(user(), (found) => {
            found.entries = found.entries.map((entry) =>
              entry.journalId === id ? { ...entry, ...changes } : entry,
            );
          }),
        ),
    };
    const check = <A, E>(work: Effect.Effect<A, E>) => Effect.andThen(user(), work);
    const { remote } = memory;
    return {
      auth,
      directory,
      remote: {
        ...remote,
        pull: (...args: Parameters<typeof remote.pull>) => check(remote.pull(...args)),
        push: (...args: Parameters<typeof remote.push>) => check(remote.push(...args)),
        putBlob: (...args: Parameters<typeof remote.putBlob>) => check(remote.putBlob(...args)),
        getBlob: (...args: Parameters<typeof remote.getBlob>) => check(remote.getBlob(...args)),
      },
    };
  };

  /** The server of the old app, which knows passwords as they are. */
  const old = {
    passwords: new Map<string, string>(),
    /** Whether the old app was used on this device by somebody with an account. */
    wereUsedHere: false,
    isOnline: true,
    /** Every password it was sent. */
    asked: new Array<string>(),
    /** How often notes were copied. */
    brought: 0,
  };

  return {
    connect,
    old,
    users,
    seen: memory.seen,
    requests: () => requests,
    killAfter: (count: number) => void (requestsLeft = count),
    setOnline: (value: boolean) => {
      online = value;
      memory.setOnline(value);
    },
  };
});
export type Cloud = Effect.Success<typeof makeCloud>;

/** As strong as the real thing is slow, so not at all. */
const passwords = Passwords.of({
  check: (password) =>
    Redacted.value(password).length < 12
      ? Effect.fail(new PasswordTooShort({ minimum: 12 }))
      : Effect.void,
  derive: (email, password) =>
    Effect.promise(async () => {
      const bytes = new TextEncoder().encode(`${email.toLowerCase()} ${Redacted.value(password)}`);
      const hash = await crypto.subtle.digest("SHA-256", bytes);
      const secret = await crypto.subtle.digest("SHA-256", hash);
      return {
        loginSecret: Redacted.make(btoa(String.fromCharCode(...new Uint8Array(secret)))),
        wrappingKey: await crypto.subtle.importKey("raw", hash, "AES-GCM", false, [
          "encrypt",
          "decrypt",
        ]),
      };
    }),
});

const oldAccountsOf = ({ old }: Cloud) => {
  return Layer.succeed(
    OldAccounts,
    OldAccounts.of({
      wereUsedHere: Effect.sync(() => old.wereUsedHere),
      signIn: (email, password) =>
        Effect.suspend((): Effect.Effect<void, WrongCredentials | Offline> => {
          if (!old.isOnline) return Effect.fail(new Offline());
          old.asked.push(Redacted.value(password));
          if (old.passwords.get(email) !== Redacted.value(password)) {
            return Effect.fail(new WrongCredentials());
          }
          return Effect.void;
        }),
      isKnown: (password) => old.asked.includes(Redacted.value(password)),
      bring: Effect.sync(() => void old.brought++),
    }),
  );
};

export const makeProfile = Effect.map(makeDevice, (device) => ({
  device,
  session: null as Account | null,
  /** False when what is typed cannot be stored. */
  canStore: true,
}));
export type Profile = Effect.Success<typeof makeProfile>;

type SceneOf<Tag> = Extract<Scene, { _tag: Tag }>;

/** One life of the app in a browser profile, from loading the page to closing it. */
export const life = <A, E>(
  profile: Profile,
  cloud: Cloud,
  body: (app: App) => Effect.Effect<A, E, Scope.Scope>,
  link: EmailLink | null = null,
): Effect.Effect<A, unknown> =>
  profile.device.run(
    Effect.gen(function* () {
      const reloaded = yield* Deferred.make<void>();
      const wake = yield* SubscriptionRef.make(0);
      const started = yield* Deferred.make<Accounts["Service"]>();
      const base = Layer.mergeAll(
        Layer.succeed(
          Page,
          Page.of({
            link,
            settled: Effect.sync(() => profile.canStore),
            reload: Effect.asVoid(Deferred.succeed(reloaded, undefined)),
            // Nobody types here, so nothing is gained by waiting for a pause.
            hides: Stream.unwrap(
              Effect.map(Deferred.await(started), ({ state }) =>
                SubscriptionRef.changes(state).pipe(
                  Stream.filter(({ sync }) => sync?._tag === "Pending"),
                  Stream.map(() => undefined),
                ),
              ),
            ),
            wakes: SubscriptionRef.changes(wake).pipe(Stream.drop(1), Stream.map(() => undefined)),
          }),
        ),
        Layer.succeed(Passwords, passwords),
        oldAccountsOf(cloud),
        Layer.succeed(Server, Server.of({ connect: Effect.succeed(cloud.connect(profile)) })),
        unsharedLock,
        RemoteImages.layer,
      );
      const context = yield* Layer.build(
        accountsLayer.pipe(
          Layer.provideMerge(journalLayer),
          Layer.provideMerge(activeJournalLayer),
          Layer.provide(base),
        ),
      );
      const actor = Context.get(context, Accounts);
      yield* Deferred.succeed(started, actor);
      const notes = Context.get(context, Journal);
      // As the app does at every start, for what arrived just before it was closed.
      yield* notes.absorb;
      const until = (isDone: (state: AccountState) => boolean) =>
        SubscriptionRef.changes(actor.state).pipe(
          Stream.filter(isDone),
          Stream.runHead,
          Effect.flatMap(Effect.fromOption),
          Effect.timeout("3 seconds"),
          Effect.tapError(() =>
            Effect.flatMap(SubscriptionRef.get(actor.state), (state) =>
              Effect.sync(() => console.error("Stuck in", JSON.stringify(state, null, 1).slice(0, 900))),
            ),
          ),
        );
      const app = {
        journalId: Context.get(context, ActiveJournal).id,
        state: SubscriptionRef.get(actor.state),
        send: (event: AccountEvent) => actor.send(event),
        until,
        /** Hears of every state from now on. */
        watch: (hear: (state: AccountState) => void) =>
          SubscriptionRef.changes(actor.state).pipe(
            Stream.runForEach((state) => Effect.sync(() => hear(state))),
            Effect.forkScoped({ startImmediately: true }),
          ),
        /** Waits for a scene, which must not be about an error unless `error` names it. */
        scene: <Tag extends Scene["_tag"]>(tag: Tag, error?: string) =>
          Effect.map(
            until(
              ({ scene }) =>
                scene._tag === tag &&
                !("isBusy" in scene && scene.isBusy) &&
                ("error" in scene ? (scene.error?._tag ?? undefined) : undefined) === error,
            ),
            ({ scene }) => scene as SceneOf<Tag>,
          ),
        synced: until(
          ({ sync }) => sync?._tag === "Idle" && sync.unsynced === 0 && sync.problems.length === 0,
        ),
        reloaded: Deferred.await(reloaded).pipe(Effect.timeout("3 seconds")),
        wake: SubscriptionRef.update(wake, (count) => count + 1),
        write: (on: string, text: string) =>
          Effect.flatMap(notes.read(day(on)), (note) =>
            notes.write(day(on), { blocks: [p(text)] }, note),
          ),
        texts: Effect.map(notes.notes, (all) =>
          Object.fromEntries(all.map((note) => [note.day, note.blocks.join("")])),
        ),
      };
      return yield* body(app);
    }),
  );
export interface App {
  readonly journalId: JournalId;
  readonly state: Effect.Effect<AccountState>;
  readonly send: (event: AccountEvent) => Effect.Effect<void>;
  readonly until: (isDone: (state: AccountState) => boolean) => Effect.Effect<AccountState, unknown>;
  readonly watch: (hear: (state: AccountState) => void) => Effect.Effect<unknown, never, Scope.Scope>;
  readonly scene: <Tag extends Scene["_tag"]>(
    tag: Tag,
    error?: string,
  ) => Effect.Effect<SceneOf<Tag>, unknown>;
  readonly synced: Effect.Effect<AccountState, unknown>;
  readonly reloaded: Effect.Effect<void, unknown>;
  readonly wake: Effect.Effect<void>;
  readonly write: (on: string, text: string) => Effect.Effect<unknown, unknown>;
  readonly texts: Effect.Effect<Record<string, string>, unknown>;
}

export const EMAIL = "ann@example.org";
export const FIRST = "first long password";
export const SECOND = "second long password";
export const secretText = (text: string) => Redacted.make(text);

export const submit = (app: App, password = FIRST, email = EMAIL) =>
  app.send({ _tag: "Submitted", email, password: secretText(password) });

export const signUp = Effect.fnUntraced(function* (app: App, password = FIRST, email = EMAIL) {
  yield* app.scene("SignedOut");
  yield* app.send({ _tag: "ModeChosen", mode: "SignUp" });
  yield* submit(app, password, email);
});

/** From the recovery key on screen to sync. Returns that key. */
export const confirmKey = Effect.fnUntraced(function* (app: App) {
  const { draft } = yield* app.scene("ShowKey");
  const recoveryKey: string = Redacted.value(draft.recovery);
  yield* app.send({ _tag: "KeySaved" });
  yield* app.scene("TypeKey");
  yield* app.send({ _tag: "KeyTyped", typed: recoveryKey });
  yield* app.scene("Linked");
  return recoveryKey;
});

export const signIn = Effect.fnUntraced(function* (app: App, password = FIRST, email = EMAIL) {
  yield* app.scene("SignedOut");
  yield* submit(app, password, email);
});
