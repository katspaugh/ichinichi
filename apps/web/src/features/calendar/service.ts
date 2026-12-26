import { sectionTypes } from "@ichinichi/core";
import { Journal } from "@ichinichi/journal";
import { spawn, type Actor } from "@ichinichi/machine";
import { Context, Effect, Layer, Stream } from "effect";
import { crashed } from "../../platform/crashed";
import { wakes } from "../../platform/wake";
import { machine, type CalendarCommand, type CalendarEvent, type CalendarState } from "./machine";

/** Which days have a note. */
export class Calendar extends Context.Service<Calendar, Actor<CalendarState, CalendarEvent>>()(
  "@ichinichi/web/Calendar",
) {
  static readonly layer = Layer.effect(
    Calendar,
    Effect.gen(function* () {
      const journal = yield* Journal;

      const run = (command: CalendarCommand): Effect.Effect<CalendarEvent | void> => {
        if (command._tag === "List") {
          return journal.days.pipe(
            Effect.map((days): CalendarEvent => ({ _tag: "Listed", days })),
            Effect.catch((error) =>
              Effect.succeed<CalendarEvent>({ _tag: "ListFailed", error }),
            ),
          );
        }
        const { day } = command;
        return journal.read(day).pipe(
          Effect.map(
            (note): CalendarEvent => ({
              _tag: "Looked",
              day,
              sectionTypes: note && sectionTypes(note.blocks),
            }),
          ),
          // The day keeps its mark. Opening it shows what is wrong.
          Effect.catch(() => Effect.void),
        );
      };

      const actor = yield* spawn(machine, {
        run,
        onCrash: (_, cause): CalendarEvent => ({ _tag: "ListFailed", error: crashed(cause) }),
      });
      yield* journal.events.pipe(
        Stream.runForEach((event) => (event._tag === "Changed" ? actor.send(event) : Effect.void)),
        Effect.forkScoped({ startImmediately: true }),
      );
      yield* wakes.pipe(
        Stream.runForEach(() => actor.send({ _tag: "Woke" })),
        Effect.forkScoped({ startImmediately: true }),
      );
      return Calendar.of(actor);
    }),
  );
}
