import { dayFromDate, type Day } from "@ichinichi/core";
import { Context, Effect, Layer, Schedule, Stream, SubscriptionRef } from "effect";
import { wakes } from "./wake";

const SECOND = 1_000;

/**
 * Milliseconds until midnight, but at most a second: timers stop while the device
 * sleeps, and what is written after waking up belongs to the new day.
 */
export function untilNextCheck(now: Date): number {
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return Math.min(SECOND, Math.max(1, midnight.getTime() - now.getTime()));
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
      yield* wakes.pipe(
        Stream.runForEach(() => check),
        Effect.forkScoped({ startImmediately: true }),
      );
      return Today.of({ day });
    }),
  );

  /** Only real changes, without the day it is now. */
  static readonly changes = Stream.unwrap(
    Effect.map(Today, ({ day }) =>
      SubscriptionRef.changes(day).pipe(Stream.changes, Stream.drop(1)),
    ),
  );
}
