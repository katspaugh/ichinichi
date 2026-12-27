import { spawn, type Actor } from "@ichinichi/machine";
import { Context, Effect, Layer, Option, Schema, Stream } from "effect";
import { crashed } from "../../platform/crashed";
import { sealedSetting } from "../../platform/sealed";
import { readSetting } from "../../platform/storage";
import { machine, type HabitsCommand, type HabitsEvent, type HabitsState } from "./machine";

const Names = Schema.Array(Schema.String);

/**
 * The current app keeps its list here, readable. It is only read: that app still uses
 * it, and moving a user over must not delete what it has.
 */
const OLD = "dailynote_pinned_habits_v1";
const readOld = () =>
  Option.getOrElse(
    Schema.decodeUnknownOption(Schema.fromJsonString(Names))(readSetting(OLD)),
    () => [],
  );

/** The habits that the user has pinned. Notes say on which days they were done. */
export class Habits extends Context.Service<Habits, Actor<HabitsState, HabitsEvent>>()(
  "@ichinichi/web/Habits",
) {
  static readonly layer = Layer.effect(
    Habits,
    Effect.gen(function* () {
      const list = yield* sealedSetting("pinned-habits", Names);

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
