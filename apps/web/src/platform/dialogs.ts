import { spawn, type Actor, type Machine } from "@ichinichi/machine";
import { Context, Effect, Layer } from "effect";
import { useVisit } from "./hooks";
import { useActor, useService } from "./runtime";

/** How many dialogs are open. */
type DialogsState = number;
type DialogsEvent = { readonly _tag: "Opened" | "Closed" | "Gone" };
type DialogsCommand = { readonly _tag: "Wait" };

/**
 * Where one dialog leads to the next, such as from the settings to a page, there is a moment
 * without any. Waiting keeps the offer from flashing up in it. If the next one takes longer to
 * come, the offer still gives way to it.
 */
export const machine: Machine<DialogsState, DialogsEvent, DialogsCommand> = {
  initial: [0],
  transition: (amount, event) => {
    switch (event._tag) {
      case "Opened":
        return [amount + 1];
      case "Closed":
        return [amount, [{ _tag: "Wait" }]];
      case "Gone":
        return [amount - 1];
    }
  },
};

/** Knows whether a dialog is open, for one that nobody has asked for and that can wait. */
export class Dialogs extends Context.Service<Dialogs, Actor<DialogsState, DialogsEvent>>()(
  "@ichinichi/web/Dialogs",
) {
  static readonly layer = Layer.effect(
    Dialogs,
    Effect.suspend(() => {
      const gone = (): DialogsEvent => ({ _tag: "Gone" });
      return spawn(machine, {
        run: () => Effect.as(Effect.sleep("100 millis"), gone()),
        onCrash: gone,
      });
    }),
  );
}

/** Belongs into every dialog that is open and may not be covered. Draws nothing. */
export function OpenDialog(): null {
  const [, send] = useActor(useService(Dialogs));
  useVisit(
    () => send({ _tag: "Opened" }),
    () => send({ _tag: "Closed" }),
  );
  return null;
}

export const useIsDialogOpen = (): boolean => useActor(useService(Dialogs))[0] > 0;
