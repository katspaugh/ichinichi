import { runTest } from "@ichinichi/testing";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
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

const OLD = "old pw";
const live = runTest;

/** A device, and a server of the old app that knows one account. */
const setUp = Effect.gen(function* () {
  const cloud = yield* makeCloud;
  cloud.old.passwords.set(EMAIL, OLD);
  return { cloud, profile: yield* makeProfile };
});
const choose = (app: App, password: string) =>
  app.send({
    _tag: "PasswordChosen",
    password: secretText(password),
    again: secretText(password),
    current: null,
  });
const name = (app: App, password = OLD) =>
  app.send({ _tag: "OldAccountNamed", email: EMAIL, password: secretText(password) });

/** Moves, from the sign-in form to sync. */
const move = (profile: Profile, cloud: Cloud) =>
  life(profile, cloud, (app) =>
    Effect.gen(function* () {
      yield* signIn(app, OLD);
      yield* app.scene("Returning");
      yield* choose(app, FIRST);
      yield* confirmKey(app);
      yield* app.synced;
    }),
  );

describe("somebody with an account of the old app", () => {
  it("signs in as before, chooses a password, and gets the notes", () =>
    live(
      Effect.gen(function* () {
        const { cloud, profile } = yield* setUp;
        cloud.old.wereUsedHere = true;
        yield* move(profile, cloud);
        expect(cloud.old).toMatchObject({ asked: [OLD], brought: 1 });
        // From now on this is an account like any other.
        const second = yield* makeProfile;
        yield* life(second, cloud, (app) => Effect.andThen(signIn(app), app.reloaded));
        expect(cloud.old).toMatchObject({ asked: [OLD], brought: 1 });
      }),
    ));

  it("is asked before the password goes to the old server, where the old app had no account", () =>
    live(
      Effect.gen(function* () {
        const { cloud, profile } = yield* setUp;
        yield* life(profile, cloud, (app) =>
          Effect.gen(function* () {
            yield* signIn(app, OLD);
            yield* app.scene("SignedOut", "WrongCredentials");
            expect(cloud.old.asked).toEqual([]);
            yield* name(app);
            yield* app.scene("Returning");
          }),
        );
        expect(cloud.old).toMatchObject({ asked: [OLD], brought: 0 });
      }),
    ));

  it("may not keep the old password, which the old server knows", () =>
    live(
      Effect.gen(function* () {
        const { cloud, profile } = yield* setUp;
        cloud.old.passwords.set(EMAIL, SECOND);
        yield* life(profile, cloud, (app) =>
          Effect.gen(function* () {
            yield* app.scene("SignedOut");
            yield* name(app, SECOND);
            yield* app.scene("Returning");
            yield* choose(app, SECOND);
            yield* app.scene("Returning", "PasswordReused");
            yield* choose(app, "too short");
            yield* app.scene("Returning", "PasswordTooShort");
            // Nor by signing up instead.
            yield* app.send({ _tag: "Closed" });
            yield* signUp(app, SECOND);
            yield* app.scene("SignedOut", "PasswordReused");
          }),
        );
        expect(cloud.users.size).toBe(0);
      }),
    ));

  it("may not go back to it later either", () =>
    live(
      Effect.gen(function* () {
        const { cloud, profile } = yield* setUp;
        cloud.old.passwords.set(EMAIL, SECOND);
        cloud.old.wereUsedHere = true;
        yield* life(profile, cloud, (app) =>
          Effect.gen(function* () {
            yield* signIn(app, SECOND);
            yield* app.scene("Returning");
            yield* choose(app, FIRST);
            yield* confirmKey(app);
            yield* app.synced;
            yield* app.send({ _tag: "ChangePasswordAsked" });
            yield* app.send({
              _tag: "PasswordChosen",
              password: secretText(SECOND),
              again: secretText(SECOND),
              current: secretText(FIRST),
            });
            yield* app.until(
              ({ scene }) =>
                scene._tag === "Linked" &&
                scene.task?._tag === "ChangePassword" &&
                scene.task.error?._tag === "PasswordReused",
            );
          }),
        );
      }),
    ));

  it("goes on with the same new password after the app was closed halfway", () =>
    live(
      Effect.gen(function* () {
        const { cloud, profile } = yield* setUp;
        cloud.old.wereUsedHere = true;
        yield* life(profile, cloud, (app) =>
          Effect.gen(function* () {
            yield* signIn(app, OLD);
            yield* app.scene("Returning");
            yield* choose(app, FIRST);
            // The account is there, but the recovery key was never confirmed.
            yield* app.scene("ShowKey");
          }),
        );
        profile.session = null;
        yield* move(profile, cloud);
        expect(cloud.users.size).toBe(1);
        expect(cloud.old.brought).toBe(1);
      }),
    ));

  it("is told to use the new password after moving on another device", () =>
    live(
      Effect.gen(function* () {
        const { cloud, profile } = yield* setUp;
        cloud.old.wereUsedHere = true;
        yield* move(profile, cloud);
        yield* life(yield* makeProfile, cloud, (app) =>
          Effect.gen(function* () {
            yield* signIn(app, OLD);
            yield* app.scene("Returning");
            yield* choose(app, SECOND);
            yield* app.scene("SignedOut", "AlreadyMoved");
            yield* submit(app);
            yield* app.reloaded;
          }),
        );
        expect(cloud.old.brought).toBe(1);
      }),
    ));
});

describe("what the old server never gets unasked", () => {
  it("is a mistyped password on a device that has an account of this app", () =>
    live(
      Effect.gen(function* () {
        const { cloud, profile } = yield* setUp;
        cloud.old.wereUsedHere = true;
        yield* life(profile, cloud, (app) =>
          Effect.gen(function* () {
            yield* signUp(app);
            yield* confirmKey(app);
            yield* app.send({ _tag: "SignOutAsked" });
            yield* app.until(({ scene }) => scene._tag === "SignOut" && scene.unsynced !== null);
            yield* app.send({ _tag: "SignOutConfirmed" });
            yield* app.reloaded;
          }),
        );
        yield* life(profile, cloud, (app) =>
          Effect.andThen(signIn(app, "first long pasword"), app.scene("SignedOut", "WrongCredentials")),
        );
        expect(cloud.old.asked).toEqual([]);
      }),
    ));

  it("is the password of a new account", () =>
    live(
      Effect.gen(function* () {
        const { cloud, profile } = yield* setUp;
        cloud.old.wereUsedHere = true;
        yield* life(profile, cloud, (app) => Effect.andThen(signUp(app), app.scene("ShowKey")));
        expect(cloud.old.asked).toEqual([]);
      }),
    ));
});

it("says plainly that the password is wrong if neither server knows it, or the old one is away", () =>
  live(
    Effect.gen(function* () {
      const { cloud, profile } = yield* setUp;
      cloud.old.wereUsedHere = true;
      yield* life(profile, cloud, (app) =>
        Effect.gen(function* () {
          yield* signIn(app, "no such password");
          yield* app.scene("SignedOut", "UnknownToOld");
          cloud.old.isOnline = false;
          yield* submit(app, OLD);
          yield* app.scene("SignedOut", "WrongCredentials");
          // Asked for by name, it has to say why it does not work.
          yield* name(app);
          yield* app.scene("SignedOut", "Offline");
        }),
      );
    }),
  ));
