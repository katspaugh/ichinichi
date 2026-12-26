import { Journal } from "@ichinichi/journal";
import { spawn, type Actor } from "@ichinichi/machine";
import { Context, Effect, Layer, Stream } from "effect";
import { machine, type NoticesEvent, type NoticesState } from "./machine";

/** Things the journal has to tell the user, whatever is on screen. */
export class Notices extends Context.Service<Notices, Actor<NoticesState, NoticesEvent>>()(
  "@ichinichi/web/Notices",
) {
  static readonly layer = Layer.effect(
    Notices,
    Effect.gen(function* () {
      const { events } = yield* Journal;
      const actor = yield* spawn(machine, {
        run: () => Effect.void,
        onCrash: (): NoticesEvent => ({ _tag: "Dismissed" }),
      });
      yield* events.pipe(
        Stream.runForEach((event) => (event._tag === "Changed" ? Effect.void : actor.send(event))),
        Effect.forkScoped({ startImmediately: true }),
      );
      return Notices.of(actor);
    }),
  );
}
