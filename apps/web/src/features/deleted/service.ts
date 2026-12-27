import { Journal } from "@ichinichi/journal";
import { spawn, type Actor } from "@ichinichi/machine";
import { Context, Effect, Layer, Stream } from "effect";
import { crashed } from "../../platform/crashed";
import { wakes } from "../../platform/wake";
import { machine, type DeletedCommand, type DeletedEvent, type DeletedState } from "./machine";

/** The deleted text of the open day. */
export class DeletedNotes extends Context.Service<
  DeletedNotes,
  Actor<DeletedState, DeletedEvent>
>()("@ichinichi/web/DeletedNotes") {
  static readonly layer = Layer.effect(
    DeletedNotes,
    Effect.gen(function* () {
      const journal = yield* Journal;

      const run = (command: DeletedCommand): Effect.Effect<DeletedEvent | void> => {
        const { day } = command;
        if (command._tag === "Look") {
          return journal.removed(day).pipe(
            Effect.map((blocks): DeletedEvent => ({ _tag: "Looked", day, blocks })),
            // The day itself says why its note cannot be read.
            Effect.catch(() => Effect.void),
          );
        }
        // Based on nothing, so that it is added to whatever the day has by now.
        return journal.write(day, { blocks: command.blocks }, null).pipe(
          Effect.map((): DeletedEvent => ({ _tag: "Restored", day })),
          Effect.catch((error) =>
            Effect.succeed<DeletedEvent>({ _tag: "RestoreFailed", day, error }),
          ),
        );
      };

      const actor = yield* spawn(machine, {
        run,
        onCrash: ({ _tag, day }, cause): DeletedEvent =>
          _tag === "Look"
            ? { _tag: "Looked", day, blocks: null }
            : { _tag: "RestoreFailed", day, error: crashed(cause) },
      });
      yield* journal.events.pipe(
        Stream.runForEach((event) => (event._tag === "Changed" ? actor.send(event) : Effect.void)),
        Effect.forkScoped({ startImmediately: true }),
      );
      yield* wakes.pipe(
        Stream.runForEach(() => actor.send({ _tag: "Woke" })),
        Effect.forkScoped({ startImmediately: true }),
      );
      return DeletedNotes.of(actor);
    }),
  );
}
