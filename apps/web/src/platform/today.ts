import { dayFromDate, type Day } from "@ichinichi/core";
import { Context, Effect, Layer, Schedule, Stream, SubscriptionRef } from "effect";

const MINUTE = 60_000;

/** Milliseconds until midnight, but at most a minute: the clock may be changed. */
export function untilNextCheck(now: Date): number {
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return Math.min(MINUTE, Math.max(1, midnight.getTime() - now.getTime()));
}

/** The day on the device's clock. Changes at midnight, and when the app wakes up. */
export class Today extends Context.Service<
  Today,
  { readonly day: SubscriptionRef.SubscriptionRef<Day> }
>()("@ichinichi/web/Today") {
  static readonly layer = Layer.effect(
    Today,
    Effect.gen(function* () {
      const now = Effect.sync(() => new Date());
      const day = yield* SubscriptionRef.make(dayFromDate(yield* now));
      const check = Effect.flatMap(now, (date) => {
        const current = dayFromDate(date);
        return SubscriptionRef.update(day, (known) => (known === current ? known : current));
      });

      yield* now.pipe(
        Effect.flatMap((date) => Effect.sleep(untilNextCheck(date))),
        Effect.andThen(check),
        Effect.repeat(Schedule.forever),
        Effect.forkScoped,
      );
      // Timers stop while the device sleeps.
      if (typeof document !== "undefined") {
        yield* Stream.fromEventListener(document, "visibilitychange").pipe(
          Stream.runForEach(() => check),
          Effect.forkScoped,
        );
      }
      return Today.of({ day });
    }),
  );

  /** Only real changes, without the day it is now. */
  static readonly changes = Stream.unwrap(
    Today.use(({ day }) =>
      Effect.succeed(SubscriptionRef.changes(day).pipe(Stream.changes, Stream.drop(1))),
    ),
  );
}
