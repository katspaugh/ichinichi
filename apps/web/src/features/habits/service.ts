import { spawn, type Actor } from "@ichinichi/machine";
import { Context, Effect, Layer, Option, Schema, Stream } from "effect";
import { readSetting } from "../../platform/storage";
import { sealedSetting } from "../autotags";
import { Notices } from "../notices";
import { machine, type HabitsCommand, type HabitsEvent, type HabitsState } from "./machine";

const Names = Schema.Array(Schema.String);

/** The current app keeps its list here, readable. It is taken over but never changed. */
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

      const notices = yield* Notices;

      const run = (command: HabitsCommand): Effect.Effect<HabitsEvent | void> =>
        command._tag === "Store"
          ? // The habit stays pinned until the app is closed.
            Effect.catch(list.write(command.pinned), (error) =>
              notices.send({ _tag: "Problem", error }),
            )
          : Effect.map(list.read, (pinned) => ({ _tag: "Known", pinned: pinned ?? readOld() }));

      const actor = yield* spawn(machine, {
        run,
        onCrash: (): HabitsEvent => ({ _tag: "Crashed" }),
      });
      yield* list.changes.pipe(
        Stream.runForEach(() => actor.send({ _tag: "ChangedElsewhere" })),
        Effect.forkScoped({ startImmediately: true }),
      );
      return Habits.of(actor);
    }),
  );
}
