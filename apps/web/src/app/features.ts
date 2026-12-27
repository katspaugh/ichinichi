import { exporting } from "../features/export";
import { importNotes, oldServer } from "../features/import";
import { Messages } from "../features/notices";
import { Intro } from "../features/intro";
import { links } from "../features/settings";
import { updates } from "../features/updates";
import { weather } from "../features/weather";
import type { Feature } from "../ui/feature";

/**
 * Everything that plugs into the app. To add a feature, export a `Feature` from
 * its `index.ts` and add one line here. Order is the order on screen.
 */
export const features: ReadonlyArray<Feature> = [
  { name: "intro", Overlay: Intro },
  { name: "messages", Overlay: Messages },
  updates,
  weather,
  importNotes(oldServer),
  exporting,
  links,
];
