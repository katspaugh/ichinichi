import { runTest } from "@ichinichi/testing";
import { Effect, SubscriptionRef } from "effect";
import { expect, it } from "vitest";
import { DeviceJournals } from "../../../src/features/account/journals";
import { openActive, openJournal, p, textsOf } from "./device";
import {
  confirmKey,
  life,
  makeCloud,
  makeProfile,
  signIn,
  signUp,
  submit,
  type App,
  type Cloud,
  type Profile,
} from "./world";

const [SHARED, HERE, THERE] = ["01-03-2024", "02-03-2024", "03-03-2024"];
const local = { [SHARED]: p("both, written here"), [HERE]: p("only here") };
const remote = { [SHARED]: p("both, from the account"), [THERE]: p("only in the account") };

const enroll = (profile: Profile, cloud: Cloud) =>
  life(profile, cloud, (app) =>
    Effect.gen(function* () {
      yield* app.write(SHARED, "both, from the account");
      yield* app.write(THERE, "only in the account");
      yield* signUp(app);
      yield* confirmKey(app);
      yield* app.synced;
    }),
  );

/** Does what the app asks for, until it is synced or wants to load the page again. */
const goOn = Effect.fnUntraced(function* (app: App) {
  const { scene } = yield* app.until(
    ({ scene, sync }) =>
      ["SignedOut", "PasswordNeeded", "Asking", "Leaving"].includes(scene._tag) ||
      (scene._tag === "Linked" && sync?._tag === "Idle" && !sync.unsynced && !sync.problems.length),
  );
  if (scene._tag === "Linked") return true;
  if (scene._tag === "SignedOut") yield* signIn(app);
  if (scene._tag === "PasswordNeeded") yield* submit(app);
  if (scene._tag === "SignedOut" || scene._tag === "PasswordNeeded") {
    const next = yield* app.until(({ scene }) => ["Asking", "Leaving"].includes(scene._tag));
    if (next.scene._tag === "Asking") yield* app.send({ _tag: "Agreed" });
  }
  if (scene._tag === "Asking") yield* app.send({ _tag: "Agreed" });
  yield* app.reloaded;
  return false;
});

/** As many lives of the app as it takes. */
const finish = Effect.fnUntraced(function* (profile: Profile, cloud: Cloud) {
  for (let lives = 1; !(yield* life(profile, cloud, goOn)); lives++) expect(lives).toBeLessThan(4);
});

const stopped = ({ device }: Profile) =>
  Effect.sync(device.hasStopped).pipe(
    Effect.delay("2 millis"),
    Effect.repeat({ until: (isStopped) => isStopped }),
  );

/** The notes from before are all there, and what has a key opens. True if both journals do. */
const expectReadable = ({ device }: Profile) =>
  device.run(
    Effect.gen(function* () {
      const { active, journals } = yield* SubscriptionRef.get(device.registry);
      expect(journals.length).toBeLessThanOrEqual(2);
      const [first, second] = journals;
      expect(yield* textsOf(yield* openJournal(first.id))).toEqual(local);
      const joined = second && (yield* (yield* DeviceJournals).open(second.id));
      // Claimed, but killed before its key was stored: nothing can have been in it yet.
      if (!joined) expect(active).toBe(first.id);
      else for (const text of Object.values(yield* textsOf(joined))) expect(text).toMatch(/both|only/);
      expect((yield* openActive).id).toBe(active);
      return Boolean(joined);
    }),
  );

const expectAll = (texts: Record<string, string>) => {
  expect(Object.keys(texts).sort()).toEqual([SHARED, HERE, THERE]);
  expect(texts[HERE]).toBe(local[HERE]);
  expect(texts[THERE]).toBe(remote[THERE]);
  for (const text of ["both, written here", "both, from the account"]) {
    expect(texts[SHARED].split(text)).toHaveLength(2);
  }
};

it("joins two journals whenever the app is killed, from signing in to being synced", () =>
  runTest(
    Effect.gen(function* () {
      let stop = 1;
      let withBoth = 0;
      for (; ; stop++) {
        const [cloud, profile] = [yield* makeCloud, yield* makeProfile];
        yield* enroll(yield* makeProfile, cloud);
        yield* life(profile, cloud, (app) =>
          Effect.andThen(
            app.write(SHARED, "both, written here"),
            app.write(HERE, "only here"),
          ),
        );
        profile.device.stopAfter(stop);
        const isDone = yield* Effect.raceFirst(
          Effect.as(finish(profile, cloud), true),
          Effect.as(stopped(profile), false),
        );
        profile.device.stopAfter(Infinity);
        if (!isDone) {
          if (yield* expectReadable(profile)) withBoth++;
          yield* finish(profile, cloud);
        }
        expectAll(yield* life(profile, cloud, (app) => Effect.andThen(app.synced, app.texts)));
        // The server has it all as well.
        const third = yield* makeProfile;
        yield* finish(third, cloud);
        expectAll(yield* life(third, cloud, (app) => Effect.andThen(app.synced, app.texts)));
        if (isDone) break;
      }
      // Registry, keys, copies, receipt and sync: a loop that ends early has tested nothing.
      expect(stop).toBeGreaterThan(12);
      expect(withBoth).toBeGreaterThan(8);
    }),
    { seconds: 50 },
  ), 60_000);
