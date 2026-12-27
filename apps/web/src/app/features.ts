import { Messages } from "../features/notices";
import { Intro } from "../features/intro";
import { updates } from "../features/updates";
import { habits } from "../features/habits";
import { search } from "../features/search";
import type { Feature } from "../ui/feature";

/**
 * Everything that plugs into the app. To add a feature, export a `Feature` from
 * its `index.ts` and add one line here. Order is the order on screen.
 */
export const features: ReadonlyArray<Feature> = [
  search,
  habits,
  { name: "intro", Overlay: Intro },
  { name: "messages", Overlay: Messages },
  updates,
];
