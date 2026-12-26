import { spawn, type Actor } from "@ichinichi/machine";
import { Context, Effect, Layer } from "effect";
import { readSetting, writeSetting } from "../../platform/storage";
import {
  machine,
  preferencesFrom,
  type PreferencesCommand,
  type PreferencesEvent,
  type PreferencesState,
  type Theme,
} from "./machine";

/** The first day of the week where the user lives. Some browsers do not know it. */
function localWeekStart(): number {
  const locale: Intl.Locale & {
    readonly getWeekInfo?: () => { readonly firstDay: number };
    readonly weekInfo?: { readonly firstDay: number };
  } = new Intl.Locale(navigator.language || "en-US");
  return ((locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay ?? 0) % 7;
}

const stored = () => preferencesFrom(readSetting, localWeekStart());

function applyTheme(theme: Theme) {
  const { dataset } = document.documentElement;
  if (theme === "system") delete dataset.theme;
  else dataset.theme = theme;
}

/** For the first paint, which does not wait until the services are built. */
export const applyStoredTheme = () => applyTheme(stored().theme);

const run = (command: PreferencesCommand) =>
  Effect.sync(() =>
    command._tag === "Store"
      ? writeSetting(command.key, command.value)
      : applyTheme(command.theme),
  );

export class Preferences extends Context.Service<
  Preferences,
  Actor<PreferencesState, PreferencesEvent>
>()("@ichinichi/web/Preferences") {
  static readonly layer = Layer.effect(
    Preferences,
    Effect.suspend(() =>
      spawn(machine(stored()), {
        run,
        onCrash: (): PreferencesEvent => ({ _tag: "PanelClosed" }),
      }),
    ),
  );
}
