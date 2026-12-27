import { account, useSignIn } from "../features/account";
import { deleted } from "../features/deleted";
import { exporting } from "../features/export";
import { importNotes, oldServer } from "../features/import";
import { Messages } from "../features/notices";
import { Intro } from "../features/intro";
import { keyboard } from "../features/keyboard";
import { links } from "../features/settings";
import { updates } from "../features/updates";
import { autotags } from "../features/autotags";
import { habits } from "../features/habits";
import { search } from "../features/search";
import { weather } from "../features/weather";
import type { Feature } from "../ui/feature";

const oldNotes = importNotes(oldServer, useSignIn);

/**
 * Everything that plugs into the app. To add a feature, export a `Feature` from
 * its `index.ts` and add one line here. Order is the order on screen.
 */
export const features: ReadonlyArray<Feature> = [
  search,
  autotags,
  habits,
  { name: "intro", Overlay: Intro },
  account(oldNotes.oldAccounts),
  { name: "messages", Overlay: Messages },
  updates,
  weather,
  deleted,
  oldNotes.feature,
  exporting,
  links,
  keyboard,
];
