import { spawn, type Actor } from "@ichinichi/machine";
import { Context, Effect, Layer } from "effect";
import { machine, type PagesEvent, type PagesState } from "./machine";

/** The pages that open from the settings. */
export class Pages extends Context.Service<Pages, Actor<PagesState, PagesEvent>>()(
  "@ichinichi/web/Pages",
) {
  static readonly layer = Layer.effect(
    Pages,
    spawn(machine, { run: () => Effect.void, onCrash: (): PagesEvent => ({ _tag: "Closed" }) }),
  );
}
