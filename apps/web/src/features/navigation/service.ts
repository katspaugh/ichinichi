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
/** Set by the current app. Someone who has signed in needs no introduction. */
const HAS_SIGNED_IN = "dailynote_has_logged_in_v1";

const run = (command: NavigationCommand) =>
  Effect.sync(() => {
    switch (command._tag) {
      case "Push":
        return window.history.pushState(null, "", command.search);
      case "Replace":
        return window.history.replaceState(null, "", command.search);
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
      const address = Effect.sync(
        (): NavigationEvent => ({ _tag: "AddressChanged", search: window.location.search }),
      );
      const actor = yield* spawn(
        machine({
          search: window.location.search,
          today: yield* SubscriptionRef.get(day),
          // The oldest versions wrote "month".
          lastView: ["day", "month"].includes(readSetting(VIEW) ?? "") ? "day" : "year",
          introSeen: readSetting(INTRO) !== null || readSetting(HAS_SIGNED_IN) !== null,
        }),
        {
          run: (command) => Effect.asVoid(run(command)),
          onCrash: (): NavigationEvent => ({
            _tag: "AddressChanged",
            search: window.location.search,
          }),
        },
      );
      yield* Stream.fromEventListener(window, "popstate").pipe(
        Stream.runForEach(() => Effect.flatMap(address, actor.send)),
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
