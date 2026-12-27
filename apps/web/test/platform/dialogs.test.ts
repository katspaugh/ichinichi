import { Context, Effect, Exit, Layer, Scope, Stream, SubscriptionRef } from "effect";
import { expect, it } from "vitest";
import { Dialogs, machine } from "../../src/platform/dialogs";

/** How many are open after these events, and what the last one asks for. */
const after = (...tags: Array<"Opened" | "Closed" | "Gone">) =>
  tags.reduce<ReturnType<typeof machine.transition>>(
    ([amount], _tag) => machine.transition(amount, { _tag }),
    machine.initial,
  );
const wait = [{ _tag: "Wait" }];

it("counts a dialog from when it opens until some time after it closed", () => {
  expect(after()).toEqual([0]);
  expect(after("Opened")).toEqual([1]);
  expect(after("Opened", "Closed")).toEqual([1, wait]);
  expect(after("Opened", "Closed", "Gone")).toEqual([0]);
});

it("counts dialogs that are open at the same time", () => {
  expect(after("Opened", "Opened", "Closed", "Gone")).toEqual([1]);
  expect(after("Opened", "Opened", "Closed", "Closed", "Gone")).toEqual([1]);
  expect(after("Opened", "Opened", "Closed", "Closed", "Gone", "Gone")).toEqual([0]);
});

it("never comes to zero while one step of a dialog replaces another", () => {
  expect(after("Opened", "Closed", "Opened")).toEqual([2]);
  expect(after("Opened", "Closed", "Opened", "Gone")).toEqual([1]);
});

it("does not take the next step of a dialog for its end", async () => {
  const scope = Effect.runSync(Scope.make());
  const dialogs = Context.get(
    await Effect.runPromise(Layer.buildWithScope(Dialogs.layer, scope)),
    Dialogs,
  );
  const seen: boolean[] = [];
  await Effect.runPromise(
    SubscriptionRef.changes(dialogs.state).pipe(
      Stream.runForEach((amount) => Effect.sync(() => seen.push(amount > 0))),
      Effect.forkIn(scope, { startImmediately: true }),
    ),
  );
  const send = (...tags: Array<"Opened" | "Closed">) =>
    Effect.runPromise(Effect.forEach(tags, (_tag) => dialogs.send({ _tag })));
  await send("Opened");
  // One card goes and another comes, as after a step of the account dialog.
  await send("Closed", "Opened");
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(seen.slice(1)).not.toContain(false);
  await send("Closed");
  await expect.poll(() => seen.at(-1)).toBe(false);
  await Effect.runPromise(Scope.close(scope, Exit.void));
});
