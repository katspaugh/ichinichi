import { spawn, type Actor } from "@ichinichi/machine";
import { Context, Effect, Layer, Stream } from "effect";
import { crashed } from "../../platform/crashed";
import { pinnedHabits, readOld } from "./list";
import { machine, type HabitsCommand, type HabitsEvent, type HabitsState } from "./machine";

/** The habits that the user has pinned. Notes say on which days they were done. */
export class Habits extends Context.Service<Habits, Actor<HabitsState, HabitsEvent>>()(
  "@ichinichi/web/Habits",
) {
  static readonly layer = Layer.effect(
    Habits,
    Effect.gen(function* () {
      const list = yield* pinnedHabits;

      const run = (command: HabitsCommand): Effect.Effect<HabitsEvent | void> =>
        command._tag === "Store"
          ? Effect.catch(list.write(command.pinned), (error) =>
              Effect.succeed<HabitsEvent>({ _tag: "StoreFailed", error }),
            )
          : list.read.pipe(
              Effect.map((pinned): HabitsEvent => ({ _tag: "Known", pinned: pinned ?? readOld() })),
              Effect.catch((error) => Effect.succeed<HabitsEvent>({ _tag: "ReadFailed", error })),
            );

      const actor = yield* spawn(machine, {
        run,
        onCrash: ({ _tag }, cause): HabitsEvent => ({
          _tag: _tag === "Store" ? "StoreFailed" : "ReadFailed",
          error: crashed(cause),
        }),
      });
      yield* list.changes.pipe(
        Stream.runForEach(() => actor.send({ _tag: "ChangedElsewhere" })),
        Effect.forkScoped({ startImmediately: true }),
      );
      return Habits.of(actor);
    }),
  );
}
