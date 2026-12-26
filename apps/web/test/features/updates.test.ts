import { Context, Effect, Layer, SubscriptionRef, type Scope } from "effect";
import { TestClock } from "effect/testing";
import { runTest } from "@ichinichi/testing";
import { expect, it } from "vitest";
import { Updates } from "../../src/features/updates/service";

/** A worker, a registration and a container that do what the test says. */
function fakeBrowser({ isControlled }: { isControlled: boolean }) {
  const messages: unknown[] = [];
  const count = { checks: 0, reloads: 0 };
  const worker = Object.assign(new EventTarget(), {
    postMessage: (message: unknown) => void messages.push(message),
  });
  const registration = Object.assign(new EventTarget(), {
    waiting: null as typeof worker | null,
    installing: null as typeof worker | null,
    update: async () => void count.checks++,
  });
  const container = Object.assign(new EventTarget(), {
    controller: isControlled ? worker : null,
    register: async () => registration,
  });
  return {
    messages,
    count,
    download: () => {
      registration.installing = worker;
      registration.dispatchEvent(new Event("updatefound"));
      return Effect.andThen(
        settle,
        Effect.sync(() => {
          registration.installing = null;
          registration.waiting = worker;
          worker.dispatchEvent(new Event("statechange"));
        }),
      );
    },
    takeOver: () => container.dispatchEvent(new Event("controllerchange")),
    browser: {
      serviceWorker: container as unknown as ServiceWorkerContainer,
      reload: () => void count.reloads++,
    },
  };
}

const settle = TestClock.adjust("10 millis").pipe(Effect.repeat({ times: 5 }));

const test = (
  title: string,
  isControlled: boolean,
  body: (
    updates: Updates["Service"],
    fake: ReturnType<typeof fakeBrowser>,
  ) => Effect.Effect<void, unknown, Scope.Scope>,
) =>
  it(title, () => {
    const fake = fakeBrowser({ isControlled });
    return runTest(
      Effect.gen(function* () {
        const services = yield* Layer.build(Updates.layerFor(() => fake.browser));
        yield* settle;
        yield* body(Context.get(services, Updates), fake);
      }).pipe(Effect.provide(TestClock.layer())),
    );
  });

const tagOf = (updates: Updates["Service"]) =>
  Effect.map(SubscriptionRef.get(updates.state), ({ _tag }) => _tag);

test("asks before it changes to a new version, then reloads", true, Effect.fnUntraced(function* (updates, fake) {
  yield* fake.download();
  yield* settle;
  expect(yield* tagOf(updates)).toBe("Ready");
  expect(fake.messages).toEqual([]);
  yield* updates.send({ _tag: "Accepted" });
  yield* settle;
  expect(fake.messages).toEqual([{ type: "SKIP_WAITING" }]);
  expect(fake.count.reloads).toBe(0);
  fake.takeOver();
  yield* settle;
  expect(fake.count.reloads).toBe(1);
}));

test("says nothing about the copy that the first visit makes", false, Effect.fnUntraced(function* (updates, fake) {
  yield* fake.download();
  fake.takeOver();
  yield* settle;
  expect(yield* tagOf(updates)).toBe("Current");
  expect(fake.count.reloads).toBe(0);
}));

test("can be postponed, and offers the update again if it did not work", true, Effect.fnUntraced(function* (updates, fake) {
  yield* fake.download();
  yield* settle;
  yield* updates.send({ _tag: "Postponed" });
  yield* settle;
  expect(yield* tagOf(updates)).toBe("Current");
  yield* fake.download();
  yield* settle;
  yield* updates.send({ _tag: "Accepted" });
  yield* settle;
  expect(yield* tagOf(updates)).toBe("Updating");
  yield* TestClock.adjust("10 seconds");
  yield* settle;
  expect(yield* tagOf(updates)).toBe("Ready");
}));

test("looks for a new version every hour", true, Effect.fnUntraced(function* (_, fake) {
  const before = fake.count.checks;
  yield* TestClock.adjust("2 hours");
  yield* settle;
  expect(fake.count.checks).toBeGreaterThanOrEqual(before + 2);
}));
