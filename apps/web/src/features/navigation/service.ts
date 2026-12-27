import { HAS_SIGNED_IN } from "@ichinichi/legacy-import";
import { spawn, type Actor } from "@ichinichi/machine";
import { Context, Effect, Layer, Stream, SubscriptionRef } from "effect";
import { readSetting, writeSetting } from "../../platform/storage";
import { Today } from "../../platform/today";
import {
  machine,
  type NavigationCommand,
  type NavigationEvent,
  type NavigationState,
} from "./machine";

const VIEW = "dailynote_view_preference_v1";
const INTRO = "dailynote_intro_seen_v1";

const address = () => window.location.search + window.location.hash;
/** The path alone, so that nothing stays behind `?`. */
const at = (next: string) => window.location.pathname + next;

const run = (command: NavigationCommand) =>
  Effect.sync(() => {
    switch (command._tag) {
      case "Push":
        return window.history.pushState(null, "", at(command.address));
      case "Replace":
        return window.history.replaceState(null, "", at(command.address));
      case "Remember":
        return writeSetting(VIEW, command.view);
      case "RememberIntro":
        return writeSetting(INTRO, "1");
    }
  });

/** Which page is open. The address bar follows it, and it follows back and forward. */
export class Navigation extends Context.Service<
  Navigation,
  Actor<NavigationState, NavigationEvent>
>()("@ichinichi/web/Navigation") {
  static readonly layer = Layer.effect(
    Navigation,
    Effect.gen(function* () {
      const { day } = yield* Today;
      const moved = (): NavigationEvent => ({ _tag: "AddressChanged", address: address() });
      const actor = yield* spawn(
        machine({
          address: address(),
          today: yield* SubscriptionRef.get(day),
          // The oldest versions wrote "month".
          lastView: ["day", "month"].includes(readSetting(VIEW) ?? "") ? "day" : "year",
          // Someone who had an account of the current app needs no introduction.
          introSeen: readSetting(INTRO) !== null || readSetting(HAS_SIGNED_IN) !== null,
        }),
        {
          run: (command) => Effect.asVoid(run(command)),
          onCrash: moved,
        },
      );
      // Also sent when somebody types another address by hand.
      yield* Stream.fromEventListener(window, "popstate").pipe(
        Stream.runForEach(() => Effect.suspend(() => actor.send(moved()))),
        Effect.forkScoped({ startImmediately: true }),
      );
      yield* Today.changes.pipe(
        Stream.runForEach((today) => actor.send({ _tag: "DayPassed", today })),
        Effect.forkScoped({ startImmediately: true }),
      );
      return Navigation.of(actor);
    }),
  );
}
