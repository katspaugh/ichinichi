import { Effect, Fiber, type Scope } from "effect";
import { TestClock } from "effect/testing";
import type { SyncState } from "@ichinichi/sync";
import { parseDay, type Day } from "@ichinichi/core";
import { makeMemoryServer, runTest } from "@ichinichi/testing";
import { expect, it } from "vitest";
import { makeDevice, today, type Device, type LateKey } from "./devices";

// Found in the app before the rewrite: it lost notes, or called them synced, while
// the key for the server's version was missing.

/** Syncs on the test clock, because the engine waits a while for a note to be merged. */
const sync = (device: Device) =>
  Effect.gen(function* () {
    const running = yield* Effect.forkChild(device.sync);
    yield* TestClock.adjust("1 second").pipe(Effect.repeat({ times: 30 }));
    return yield* Fiber.join(running);
  });

const isInStep = (state: SyncState) =>
  state._tag === "Idle" && state.problems.length === 0 && state.unsynced === 0;

/** The phone cannot open what the laptop seals until the key arrives. */
const test = (
  title: string,
  body: (context: { phone: Device; laptop: Device; key: LateKey }) => Effect.Effect<void, unknown, Scope.Scope>,
) =>
  it(title, () =>
    runTest(
      Effect.gen(function* () {
        const server = yield* makeMemoryServer;
        const key: LateKey = { hasArrived: false, nonces: new Set() };
        const phone = yield* makeDevice(server, { waitsFor: key });
        const laptop = yield* makeDevice(server, { sealsWith: key });
        yield* body({ phone, laptop, key });
      }).pipe(Effect.provide(TestClock.layer())),
    ),
  );

for (const isEditedBefore of [true, false]) {
  const when = isEditedBefore ? "before" : "after";
  test(`keeps both texts if the local note is edited ${when} the key arrives`, Effect.fnUntraced(function* ({ phone, laptop, key }) {
    yield* laptop.type("theirs");
    yield* sync(laptop);
    yield* phone.type("mine");
    expect(isInStep(yield* sync(phone))).toBe(false);
    expect(yield* phone.blocks).toEqual(["mine"]);

    if (isEditedBefore) {
      yield* phone.type("mine, edited");
      expect(isInStep(yield* sync(phone))).toBe(false);
    }
    key.hasArrived = true;
    yield* sync(phone);
    if (!isEditedBefore) {
      expect(yield* phone.blocks).toEqual(["mine", "theirs"]);
      yield* phone.type("mine, edited", "theirs");
    }
    expect(isInStep(yield* sync(phone))).toBe(true);
    expect(isInStep(yield* sync(laptop))).toBe(true);
    for (const device of [phone, laptop]) {
      expect(yield* device.blocks).toEqual(["mine, edited", "theirs"]);
    }
  }));
}

test("gets past pages of notes it cannot open, and shows them once the key arrives", Effect.fnUntraced(function* ({ phone, laptop, key }) {
  // More than one page.
  const days = Array.from({ length: 120 }, (_, index) => {
    const month = String(1 + Math.floor(index / 28)).padStart(2, "0");
    return parseDay(`${String(1 + (index % 28)).padStart(2, "0")}-${month}-2025`) as Day;
  });
  for (const day of days) yield* laptop.journal.write(day, { blocks: [`note of ${day}`] }, null);
  yield* sync(laptop);
  key.nonces.delete([...key.nonces].at(-1) ?? "");

  const state = yield* sync(phone);
  expect(state).toMatchObject({ _tag: "Idle", unsynced: days.length - 1 });
  expect(yield* phone.journal.days).toHaveLength(1);

  key.hasArrived = true;
  yield* phone.journal.absorb;
  expect(yield* phone.journal.days).toHaveLength(days.length);
  expect(isInStep(yield* sync(phone))).toBe(true);
}));

test("says that a note is missing while its key is", Effect.fnUntraced(function* ({ phone, laptop }) {
  yield* laptop.type("theirs");
  yield* sync(laptop);
  yield* sync(phone);
  expect(yield* phone.journal.read(today)).toBeNull();
  expect(phone.events).toContainEqual({
    _tag: "Problem",
    error: expect.objectContaining({ _tag: "UnknownKey" }),
  });
}));
