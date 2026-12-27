import { Context, Effect, Exit, Layer, Scope, Stream, SubscriptionRef } from "effect";
import { expect, it } from "vitest";
import { Dialogs } from "../../src/platform/dialogs";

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
