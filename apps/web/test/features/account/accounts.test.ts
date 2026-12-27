import { runTest } from "@ichinichi/testing";
import { Effect, Redacted } from "effect";
import { describe, expect, it } from "vitest";
import { p } from "./device";
import {
  confirmKey,
  EMAIL,
  FIRST,
  life,
  makeCloud,
  makeProfile,
  SECOND,
  secretText,
  signIn,
  signUp,
  submit,
  type App,
  type Cloud,
  type Profile,
} from "./world";

const live = runTest;

/** A device with an account, sync and one note. Returns the recovery key. */
const enroll = (profile: Profile, cloud: Cloud) =>
  life(profile, cloud, (app) =>
    Effect.gen(function* () {
      yield* app.write("01-03-2024", "from the first device");
      yield* signUp(app);
      const key = yield* confirmKey(app);
      yield* app.synced;
      return key;
    }),
  );

const linkFor = (cloud: Cloud, purpose: "Reset" | "Confirm", email = EMAIL) => {
  const account = cloud.users.get(email)?.account ?? { id: "nobody", email };
  return {
    _tag: "Session" as const,
    purpose,
    account,
    accessToken: Redacted.make(account.id),
    refreshToken: Redacted.make("refresh"),
  };
};

const linkedAndSynced = (app: App) => Effect.andThen(app.scene("Linked"), app.synced);

/** Signs in on a device that has no notes, until those of the account are there. */
const joinEmptyDevice = Effect.fnUntraced(function* (
  profile: Profile,
  cloud: Cloud,
  password = FIRST,
) {
  yield* life(profile, cloud, (app) => Effect.andThen(signIn(app, password), app.reloaded));
  return yield* life(profile, cloud, (app) => Effect.andThen(linkedAndSynced(app), app.texts));
});

describe("setting up sync", () => {
  it("sends nothing before the whole recovery key is typed back", () =>
    live(
      Effect.gen(function* () {
        const [cloud, profile] = [yield* makeCloud, yield* makeProfile];
        yield* life(profile, cloud, (app) =>
          Effect.gen(function* () {
            yield* app.write("01-03-2024", "private");
            yield* signUp(app);
            const { draft } = yield* app.scene("ShowKey");
            yield* app.send({ _tag: "KeySaved" });
            yield* app.send({ _tag: "KeyTyped", typed: Redacted.value(draft.recovery).slice(0, -1) });
            yield* app.scene("TypeKey", "RecoveryKeyMismatch");
            expect(cloud.users.get(EMAIL)?.entries).toEqual([]);
            expect(cloud.seen).toEqual([]);
            expect((yield* app.state).sync).toBeNull();

            yield* app.send({ _tag: "KeyTyped", typed: Redacted.value(draft.recovery) });
            yield* linkedAndSynced(app);
            expect(cloud.users.get(EMAIL)?.entries).toHaveLength(1);
            expect(cloud.seen).toHaveLength(1);
          }),
        );
      }),
    ));

  it("a reload halfway starts no sync, and asks for the password and a new key", () =>
    live(
      Effect.gen(function* () {
        const [cloud, profile] = [yield* makeCloud, yield* makeProfile];
        const first = yield* life(profile, cloud, (app) =>
          Effect.gen(function* () {
            yield* app.write("01-03-2024", "private");
            yield* signUp(app);
            const { draft } = yield* app.scene("ShowKey");
            yield* app.send({ _tag: "KeySaved" });
            yield* app.scene("TypeKey");
            return Redacted.value(draft.recovery);
          }),
        );
        yield* life(profile, cloud, (app) =>
          Effect.gen(function* () {
            yield* app.scene("PasswordNeeded");
            expect((yield* app.state).isOpen).toBe(false);
            expect((yield* app.state).sync).toBeNull();
            expect(cloud.seen).toEqual([]);
            yield* submit(app);
            const { draft } = yield* app.scene("ShowKey");
            expect(Redacted.value(draft.recovery)).not.toBe(first);
            yield* confirmKey(app);
            yield* app.synced;
          }),
        );
      }),
    ));

  it("goes on after the app was killed at any request", () =>
    live(
      Effect.gen(function* () {
        const calm = yield* makeCloud;
        yield* enroll(yield* makeProfile, calm);
        const total = calm.requests();
        expect(total).toBe(2);
        for (let stop = 1; stop <= total; stop++) {
          const [cloud, profile] = [yield* makeCloud, yield* makeProfile];
          cloud.killAfter(stop);
          yield* life(profile, cloud, (app) =>
            Effect.gen(function* () {
              yield* app.write("01-03-2024", "from the first device");
              yield* signUp(app);
              if (stop === 1) return yield* app.scene("SignedOut", "Crashed");
              const { draft } = yield* app.scene("ShowKey");
              yield* app.send({ _tag: "KeySaved" });
              yield* app.send({ _tag: "KeyTyped", typed: Redacted.value(draft.recovery) });
              return yield* app.scene("Storing", "Crashed");
            }),
          );
          cloud.killAfter(Infinity);
          yield* life(profile, cloud, (app) =>
            Effect.gen(function* () {
              if (stop === 1) {
                yield* app.scene("PasswordNeeded");
                yield* submit(app);
                yield* confirmKey(app);
              }
              yield* linkedAndSynced(app);
              expect(yield* app.texts).toEqual({ "01-03-2024": p("from the first device") });
            }),
          );
          expect(cloud.users.get(EMAIL)?.entries).toHaveLength(1);
        }
      }), { seconds: 25 }), 30_000);

  it("syncs again after a reload, even without a connection at first", () =>
    live(
      Effect.gen(function* () {
        const [cloud, profile] = [yield* makeCloud, yield* makeProfile];
        yield* enroll(profile, cloud);
        cloud.setOnline(false);
        yield* life(profile, cloud, (app) =>
          Effect.gen(function* () {
            yield* app.scene("Linked");
            yield* app.until(({ sync }) => sync?._tag === "Waiting");
            yield* app.write("02-03-2024", "offline");
            cloud.setOnline(true);
            yield* app.wake;
            yield* app.synced;
          }),
        );
        expect(Object.keys(yield* joinEmptyDevice(yield* makeProfile, cloud))).toHaveLength(2);
      }),
    ));
});

describe("signing in on another device", () => {
  it("shows the notes of the account", () =>
    live(
      Effect.gen(function* () {
        const cloud = yield* makeCloud;
        yield* enroll(yield* makeProfile, cloud);
        expect(yield* joinEmptyDevice(yield* makeProfile, cloud)).toEqual({
          "01-03-2024": p("from the first device"),
        });
      }),
    ));

  it("asks before it adds the notes that are there", () =>
    live(
      Effect.gen(function* () {
        const [cloud, second] = [yield* makeCloud, yield* makeProfile];
        yield* enroll(yield* makeProfile, cloud);
        yield* life(second, cloud, (app) =>
          Effect.gen(function* () {
            yield* app.write("02-03-2024", "from the second device");
            yield* signIn(app);
            const { relation } = yield* app.scene("Asking");
            expect(relation).toEqual({ _tag: "Local", notes: 1, deleted: 0 });
            expect(cloud.seen).toHaveLength(1);
            yield* app.send({ _tag: "Agreed" });
            yield* app.reloaded;
          }),
        );
        yield* life(second, cloud, (app) =>
          Effect.gen(function* () {
            yield* linkedAndSynced(app);
            expect(yield* app.texts).toEqual({
              "01-03-2024": p("from the first device"),
              "02-03-2024": p("from the second device"),
            });
          }),
        );
        expect(cloud.seen).toHaveLength(2);
      }),
    ));

  it("leaves them alone if the user signs out instead", () =>
    live(
      Effect.gen(function* () {
        const [cloud, second] = [yield* makeCloud, yield* makeProfile];
        yield* enroll(yield* makeProfile, cloud);
        yield* life(second, cloud, (app) =>
          Effect.gen(function* () {
            yield* app.write("02-03-2024", "mine alone");
            yield* signIn(app);
            yield* app.scene("Asking");
            yield* app.send({ _tag: "SignOutAsked" });
            yield* app.until(({ scene }) => scene._tag === "SignOut" && scene.unsynced === 0);
            // They belong to nobody, so they stay on screen.
            expect((yield* app.state).scene).toMatchObject({ hidesNotes: false });
            yield* app.send({ _tag: "SignOutConfirmed" });
            yield* app.reloaded;
          }),
        );
        yield* life(second, cloud, (app) =>
          Effect.gen(function* () {
            yield* app.scene("SignedOut");
            expect(yield* app.texts).toEqual({ "02-03-2024": p("mine alone") });
          }),
        );
        expect(cloud.seen).toHaveLength(1);
      }),
    ));

  it("puts the journal of someone else aside, and brings it back with them", () =>
    live(
      Effect.gen(function* () {
        const [cloud, shared] = [yield* makeCloud, yield* makeProfile];
        yield* enroll(shared, cloud);
        shared.session = null; // It ended without signing out.
        yield* life(shared, cloud, (app) =>
          Effect.gen(function* () {
            yield* app.until(({ sync }) => sync?._tag === "SignedOut");
            yield* app.write("03-03-2024", "not synced");
          }),
        );
        const bob = yield* makeProfile;
        yield* life(bob, cloud, (app) =>
          Effect.gen(function* () {
            yield* signUp(app, FIRST, "bob@example.org");
            yield* confirmKey(app);
          }),
        );
        // Signed in as somebody else, in a tab that did not know of the notes here.
        shared.session = cloud.users.get("bob@example.org")!.account;
        yield* life(shared, cloud, (app) =>
          Effect.gen(function* () {
            yield* app.scene("PasswordNeeded");
            yield* submit(app, FIRST, "bob@example.org");
            const { relation } = yield* app.scene("Asking");
            expect(relation).toEqual({ _tag: "Foreign", email: EMAIL, unsynced: 1 });
            yield* app.send({ _tag: "Agreed" });
            yield* app.reloaded;
          }),
        );
        yield* life(shared, cloud, (app) =>
          Effect.gen(function* () {
            yield* linkedAndSynced(app);
            expect(yield* app.texts).toEqual({});
            yield* app.send({ _tag: "SignOutAsked" });
            yield* app.until(({ scene }) => scene._tag === "SignOut" && scene.unsynced === 0);
            yield* app.send({ _tag: "SignOutConfirmed" });
            yield* app.reloaded;
          }),
        );
        expect(Object.keys(yield* joinEmptyDevice(shared, cloud)).sort()).toEqual([
          "01-03-2024",
          "03-03-2024",
        ]);
      }),
    ));

  it("two devices that set up sync at once end up with one journal", () =>
    live(
      Effect.gen(function* () {
        const [cloud, one, two] = [yield* makeCloud, yield* makeProfile, yield* makeProfile];
        yield* life(one, cloud, (first) =>
          Effect.gen(function* () {
            yield* first.write("01-03-2024", "one");
            yield* signUp(first);
            yield* first.scene("ShowKey");
            yield* life(two, cloud, (second) =>
              Effect.gen(function* () {
                yield* second.write("02-03-2024", "two");
                yield* signIn(second);
                yield* confirmKey(second);
                yield* second.synced;
              }),
            );
            const { draft } = yield* first.scene("ShowKey");
            yield* first.send({ _tag: "KeySaved" });
            yield* first.send({ _tag: "KeyTyped", typed: Redacted.value(draft.recovery) });
            yield* first.scene("Linked");
            yield* first.synced;
          }),
        );
        // The other device learns of the newer journal. Only the password opens it there.
        yield* life(two, cloud, (app) =>
          Effect.gen(function* () {
            yield* app.scene("PasswordNeeded");
            yield* submit(app);
            yield* app.reloaded;
          }),
        );
        yield* life(two, cloud, (app) =>
          Effect.gen(function* () {
            yield* linkedAndSynced(app);
            expect(Object.keys(yield* app.texts).sort()).toEqual(["01-03-2024", "02-03-2024"]);
          }),
        );
      }),
    ));
});

describe("signing out", () => {
  it("says what is not synced, and the notes come back with the account", () =>
    live(
      Effect.gen(function* () {
        const [cloud, profile] = [yield* makeCloud, yield* makeProfile];
        yield* enroll(profile, cloud);
        yield* life(profile, cloud, (app) =>
          Effect.gen(function* () {
            yield* linkedAndSynced(app);
            cloud.setOnline(false);
            yield* app.write("02-03-2024", "not synced");
            yield* app.send({ _tag: "SignOutAsked" });
            yield* app.send({ _tag: "SignOutConfirmed" });
            // Asked too early: nobody has seen the number yet.
            yield* app.until(({ scene }) => scene._tag === "SignOut" && scene.unsynced === 1);
            yield* app.send({ _tag: "SignOutConfirmed" });
            yield* app.reloaded;
          }),
        );
        expect(profile.session).toBeNull();
        yield* life(profile, cloud, (app) =>
          Effect.gen(function* () {
            yield* app.scene("SignedOut");
            expect(yield* app.texts).toEqual({});
          }),
        );
        cloud.setOnline(true);
        expect(Object.keys(yield* joinEmptyDevice(profile, cloud))).toHaveLength(2);
      }),
    ));

  it("waits for text that cannot be stored", () =>
    live(
      Effect.gen(function* () {
        const [cloud, profile] = [yield* makeCloud, yield* makeProfile];
        yield* enroll(profile, cloud);
        yield* life(profile, cloud, (app) =>
          Effect.gen(function* () {
            yield* linkedAndSynced(app);
            yield* app.send({ _tag: "SignOutAsked" });
            yield* app.until(({ scene }) => scene._tag === "SignOut" && scene.unsynced === 0);
            profile.canStore = false;
            yield* app.send({ _tag: "SignOutConfirmed" });
            yield* app.scene("SignOut", "NotStored");
            expect(profile.session).not.toBeNull();
          }),
        );
      }),
    ));

  it("in one tab reloads the others", () =>
    live(
      Effect.gen(function* () {
        const [cloud, profile] = [yield* makeCloud, yield* makeProfile];
        yield* enroll(profile, cloud);
        yield* life(profile, cloud, (one) =>
          life(profile, cloud, (two) =>
            Effect.gen(function* () {
              yield* linkedAndSynced(one);
              yield* linkedAndSynced(two);
              yield* one.send({ _tag: "SignOutAsked" });
              yield* one.until(({ scene }) => scene._tag === "SignOut" && scene.unsynced === 0);
              yield* one.send({ _tag: "SignOutConfirmed" });
              yield* Effect.all([one.reloaded, two.reloaded]);
            }),
          ),
        );
      }),
    ));

  it("is not what an ended session does: the notes stay open", () =>
    live(
      Effect.gen(function* () {
        const [cloud, profile] = [yield* makeCloud, yield* makeProfile];
        yield* enroll(profile, cloud);
        profile.session = null;
        yield* life(profile, cloud, (app) =>
          Effect.gen(function* () {
            yield* app.scene("Linked");
            yield* app.until(({ sync }) => sync?._tag === "SignedOut");
            expect(Object.keys(yield* app.texts)).toHaveLength(1);
            yield* app.send({ _tag: "SyncClicked" });
            yield* app.scene("PasswordNeeded");
            yield* submit(app);
            yield* linkedAndSynced(app);
          }),
        );
      }),
    ));
});

const choose = (app: App, password: string, current: string | null) =>
  app.send({
    _tag: "PasswordChosen",
    password: secretText(password),
    again: secretText(password),
    current: current === null ? null : secretText(current),
  });

describe("changing the password", () => {
  it("needs the current one, and the new one then works everywhere", () =>
    live(
      Effect.gen(function* () {
        const [cloud, profile] = [yield* makeCloud, yield* makeProfile];
        yield* enroll(profile, cloud);
        yield* life(profile, cloud, (app) =>
          Effect.gen(function* () {
            yield* linkedAndSynced(app);
            yield* app.send({ _tag: "ChangePasswordAsked" });
            const failsWith = (error: string) =>
              app.until(
                ({ scene }) =>
                  scene._tag === "Linked" &&
                  scene.task?._tag === "ChangePassword" &&
                  scene.task.error?._tag === error,
              );
            yield* choose(app, SECOND, "not the current one");
            yield* failsWith("WrongCurrentPassword");
            yield* choose(app, "short", FIRST);
            yield* failsWith("PasswordTooShort");
            yield* choose(app, SECOND, FIRST);
            yield* app.until(
              ({ scene }) => scene._tag === "Linked" && scene.task?._tag === "PasswordChanged",
            );
          }),
        );
        expect(Array.isArray(cloud.users.get(EMAIL)?.entries[0].passwordSlot)).toBe(false);
        yield* joinEmptyDevice(yield* makeProfile, cloud, SECOND);
        yield* life(yield* makeProfile, cloud, (app) =>
          Effect.andThen(signIn(app, FIRST), app.scene("SignedOut", "WrongCredentials")),
        );
      }),
    ));

  it("interrupted anywhere, leaves a password that opens the notes, and the recovery key", () =>
    live(
      Effect.gen(function* () {
        for (let stop = 1; stop <= 3; stop++) {
          const [cloud, profile] = [yield* makeCloud, yield* makeProfile];
          const recoveryKey = yield* enroll(profile, cloud);
          cloud.killAfter(stop);
          yield* life(profile, cloud, (app) =>
            Effect.gen(function* () {
              yield* linkedAndSynced(app);
              yield* app.send({ _tag: "ChangePasswordAsked" });
              yield* choose(app, SECOND, FIRST);
              yield* app.until(
                ({ scene }) =>
                  scene._tag === "Linked" &&
                  (scene.task?._tag === "PasswordChanged" ||
                    (scene.task?._tag === "ChangePassword" && scene.task.error?._tag === "Crashed")),
              );
            }),
          );
          cloud.killAfter(Infinity);
          const works = stop === 1 ? FIRST : SECOND;
          const { entries } = cloud.users.get(EMAIL)!;

          // The recovery key opens it, whatever the state of the password.
          const saved = [...entries];
          cloud.users.get(EMAIL)!.entries = entries.map((entry) => ({ ...entry, passwordSlot: [] }));
          yield* life(yield* makeProfile, cloud, (app) =>
            Effect.gen(function* () {
              yield* signIn(app, works);
              yield* app.scene("Locked");
              yield* app.send({ _tag: "KeyTyped", typed: recoveryKey });
              yield* app.reloaded;
            }),
          );
          cloud.users.get(EMAIL)!.entries = saved;

          // So does the password that signs in. That also tidies up.
          expect(Object.keys(yield* joinEmptyDevice(yield* makeProfile, cloud, works))).toHaveLength(1);
          expect(Array.isArray(cloud.users.get(EMAIL)?.entries[0].passwordSlot)).toBe(false);
        }
      }), { seconds: 25 }), 30_000);
});

describe("another tab that signed in as somebody else", () => {
  it("cannot make this one give away keys or change a password", () =>
    live(
      Effect.gen(function* () {
        const [cloud, profile] = [yield* makeCloud, yield* makeProfile];
        yield* enroll(profile, cloud);
        yield* life(yield* makeProfile, cloud, (app) =>
          Effect.andThen(signUp(app, FIRST, "eve@example.org"), app.scene("ShowKey")),
        );
        const eve = cloud.users.get("eve@example.org")!;
        const before = { ...eve };

        const fresh = yield* makeProfile;
        yield* life(fresh, cloud, (app) =>
          Effect.gen(function* () {
            yield* signUp(app, FIRST, "cat@example.org");
            const { draft } = yield* app.scene("ShowKey");
            fresh.session = eve.account;
            yield* app.send({ _tag: "KeySaved" });
            yield* app.send({ _tag: "KeyTyped", typed: Redacted.value(draft.recovery) });
            yield* app.scene("Storing", "Unauthorized");
          }),
        );
        yield* life(
          yield* makeProfile,
          cloud,
          (app) =>
            Effect.gen(function* () {
              yield* app.scene("NewPassword");
              yield* choose(app, SECOND, null);
              yield* app.scene("NewPassword", "LinkForOther");
            }),
          { ...linkFor(cloud, "Reset"), accessToken: Redacted.make(eve.account.id) },
        );
        expect(eve).toEqual(before);
      }),
    ));
});

describe("a forgotten password", () => {
  const reset = (profile: Profile, cloud: Cloud, body: (app: App) => Effect.Effect<unknown, unknown>) =>
    life(
      profile,
      cloud,
      (app) =>
        Effect.gen(function* () {
          yield* app.scene("NewPassword");
          expect((yield* app.state).isOpen).toBe(true);
          yield* choose(app, SECOND, null);
          yield* body(app);
        }),
      linkFor(cloud, "Reset"),
    );

  it("costs nothing on a device that has the notes", () =>
    live(
      Effect.gen(function* () {
        const [cloud, profile] = [yield* makeCloud, yield* makeProfile];
        yield* enroll(profile, cloud);
        yield* reset(profile, cloud, linkedAndSynced);
        yield* joinEmptyDevice(yield* makeProfile, cloud, SECOND);
      }),
    ));

  it("needs the recovery key elsewhere, once", () =>
    live(
      Effect.gen(function* () {
        const [cloud, second] = [yield* makeCloud, yield* makeProfile];
        const recoveryKey = yield* enroll(yield* makeProfile, cloud);
        yield* reset(second, cloud, (app) =>
          Effect.gen(function* () {
            yield* app.scene("Locked");
            yield* app.send({ _tag: "KeyTyped", typed: "ABCD" });
            yield* app.scene("Locked", "InvalidRecoveryKey");
            yield* app.send({ _tag: "KeyTyped", typed: recoveryKey });
            yield* app.reloaded;
          }),
        );
        yield* joinEmptyDevice(yield* makeProfile, cloud, SECOND);
      }),
    ));

  it("or the earlier password, if the user remembers it after all", () =>
    live(
      Effect.gen(function* () {
        const cloud = yield* makeCloud;
        yield* enroll(yield* makeProfile, cloud);
        yield* reset(yield* makeProfile, cloud, (app) =>
          Effect.gen(function* () {
            yield* app.scene("Locked");
            yield* app.send({ _tag: "OldPasswordTyped", password: secretText("something else") });
            yield* app.scene("Locked", "WrongSecret");
            yield* app.send({ _tag: "OldPasswordTyped", password: secretText(FIRST) });
            yield* app.reloaded;
          }),
        );
        yield* joinEmptyDevice(yield* makeProfile, cloud, SECOND);
      }),
    ));

  it("with neither, a new journal begins and the old one stays on the server", () =>
    live(
      Effect.gen(function* () {
        const [cloud, second] = [yield* makeCloud, yield* makeProfile];
        yield* enroll(yield* makeProfile, cloud);
        yield* reset(second, cloud, (app) =>
          Effect.gen(function* () {
            yield* app.scene("Locked");
            yield* app.send({ _tag: "NewJournalChosen" });
            expect((yield* app.state).scene._tag).toBe("Locked");
            yield* app.send({ _tag: "GivingUp", isGivingUp: true });
            yield* app.send({ _tag: "NewJournalChosen" });
            yield* confirmKey(app);
            yield* app.synced;
          }),
        );
        expect(cloud.users.get(EMAIL)?.entries).toHaveLength(2);
      }),
    ));

  it("a link signs nobody in before a password is chosen", () =>
    live(
      Effect.gen(function* () {
        const [cloud, second] = [yield* makeCloud, yield* makeProfile];
        yield* enroll(yield* makeProfile, cloud);
        yield* life(
          second,
          cloud,
          (app) =>
            Effect.gen(function* () {
              const { account } = yield* app.scene("NewPassword");
              expect(account.email).toBe(EMAIL);
              expect(second.session).toBeNull();
            }),
          linkFor(cloud, "Reset"),
        );
        yield* life(
          second,
          cloud,
          (app) =>
            Effect.gen(function* () {
              expect((yield* app.scene("SignedOut")).email).toBe(EMAIL);
              expect((yield* app.state).isOpen).toBe(true);
              expect(second.session).toBeNull();
            }),
          linkFor(cloud, "Confirm"),
        );
      }),
    ));

  it("a link for another account is refused where somebody has notes", () =>
    live(
      Effect.gen(function* () {
        const [cloud, profile] = [yield* makeCloud, yield* makeProfile];
        yield* enroll(profile, cloud);
        yield* life(yield* makeProfile, cloud, (app) =>
          Effect.andThen(signUp(app, FIRST, "eve@example.org"), app.scene("ShowKey")),
        );
        yield* life(
          profile,
          cloud,
          (app) =>
            Effect.gen(function* () {
              const { task } = yield* app.scene("Linked");
              expect(task).toMatchObject({ _tag: "Details", error: { _tag: "LinkForOther" } });
              yield* app.synced;
            }),
          linkFor(cloud, "Reset", "eve@example.org"),
        );
        expect(profile.session?.email).toBe(EMAIL);
      }),
    ));

  it("an old link says so, and changes nothing", () =>
    live(
      Effect.gen(function* () {
        const cloud = yield* makeCloud;
        yield* life(
          yield* makeProfile,
          cloud,
          (app) =>
            Effect.gen(function* () {
              yield* app.scene("SignedOut", "LinkExpired");
              expect((yield* app.state).isOpen).toBe(true);
            }),
          { _tag: "Expired" },
        );
      }),
    ));
});

describe("signing out", () => {
  it("can be tried again when the last words could not be stored at first", () =>
    live(
      Effect.gen(function* () {
        const [cloud, profile] = [yield* makeCloud, yield* makeProfile];
        yield* enroll(profile, cloud);
        yield* life(profile, cloud, (app) =>
          Effect.gen(function* () {
            yield* linkedAndSynced(app);
            profile.canStore = false;
            yield* app.send({ _tag: "SignOutAsked" });
            yield* app.scene("SignOut", "NotStored");
            profile.canStore = true;
            yield* app.send({ _tag: "SignOutAsked" });
            yield* app.until(({ scene }) => scene._tag === "SignOut" && scene.unsynced === 0);
            expect((yield* app.state).scene).toMatchObject({ hidesNotes: true });
            yield* app.send({ _tag: "SignOutConfirmed" });
            yield* app.reloaded;
          }),
        );
      }),
    ));
});

describe("waking up while the password is asked for", () => {
  it("changes nothing on screen, unless another tab has finished", () =>
    live(
      Effect.gen(function* () {
        const [cloud, profile] = [yield* makeCloud, yield* makeProfile];
        yield* life(profile, cloud, (app) => Effect.andThen(signUp(app), app.scene("ShowKey")));
        yield* life(profile, cloud, (app) =>
          Effect.gen(function* () {
            const { account } = yield* app.scene("PasswordNeeded");
            const seen: string[] = [];
            yield* app.watch(({ scene }) => void seen.push(scene._tag));
            for (const isOnline of [true, false, true]) {
              cloud.setOnline(isOnline);
              yield* app.wake;
              yield* Effect.sleep("50 millis");
            }
            expect(new Set(seen)).toEqual(new Set(["PasswordNeeded"]));
            // The other tab.
            yield* life(profile, cloud, (tab) =>
              Effect.gen(function* () {
                yield* tab.scene("PasswordNeeded");
                yield* submit(tab);
                yield* confirmKey(tab);
              }),
            );
            yield* app.wake;
            expect((yield* app.scene("Linked")).account).toEqual(account);
          }),
        );
      }),
    ));
});

describe("what a newer app has stored", () => {
  it("is never called a wrong password, and never written over", () =>
    live(
      Effect.gen(function* () {
        const [cloud, profile] = [yield* makeCloud, yield* makeProfile];
        yield* enroll(profile, cloud);
        const user = cloud.users.get(EMAIL)!;
        user.entries = user.entries.map((entry) => ({ ...entry, passwordSlot: { v: 2, x: "new" } }));
        yield* life(yield* makeProfile, cloud, (app) =>
          Effect.gen(function* () {
            yield* signIn(app);
            expect(yield* app.scene("Locked")).toMatchObject({ isTooNew: true });
            yield* app.send({ _tag: "OldPasswordTyped", password: secretText(FIRST) });
            yield* app.scene("Locked", "NewerSlotFormat");
          }),
        );
        yield* life(profile, cloud, (app) =>
          Effect.gen(function* () {
            yield* linkedAndSynced(app);
            yield* app.send({ _tag: "ChangePasswordAsked" });
            yield* choose(app, SECOND, FIRST);
            yield* app.until(
              ({ scene }) =>
                scene._tag === "Linked" &&
                scene.task?._tag === "ChangePassword" &&
                scene.task.error?._tag === "NewerSlotFormat",
            );
          }),
        );
        expect(user.entries[0].passwordSlot).toEqual({ v: 2, x: "new" });
      }),
    ));

  it("does not keep the recovery key from opening the notes", () =>
    live(
      Effect.gen(function* () {
        const [cloud, second] = [yield* makeCloud, yield* makeProfile];
        const recoveryKey = yield* enroll(yield* makeProfile, cloud);
        const user = cloud.users.get(EMAIL)!;
        const newer = { v: 2, x: "new" };
        user.entries = user.entries.map((entry) => ({ ...entry, passwordSlot: newer }));
        yield* life(second, cloud, (app) =>
          Effect.gen(function* () {
            yield* signIn(app);
            yield* app.scene("Locked");
            yield* app.send({ _tag: "KeyTyped", typed: recoveryKey });
            yield* app.reloaded;
          }),
        );
        yield* life(second, cloud, (app) =>
          Effect.gen(function* () {
            yield* linkedAndSynced(app);
            expect(yield* app.texts).toEqual({ "01-03-2024": p("from the first device") });
          }),
        );
        expect(user.entries.map(({ passwordSlot }) => passwordSlot)).toEqual([newer]);
      }),
    ));
});
