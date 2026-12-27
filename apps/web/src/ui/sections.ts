import type { DayMark } from "./feature";

/**
 * The header of a section, such as `+run`, and an empty line to write in. For habit
 * chips, with `addToNewEntry`. `type` is one that `sectionTypes` finds in notes.
 */
export const newSection = (type: string): ReadonlyArray<string> => [
  `<div data-section-type="${type}">+${type}</div>`,
  "<div><br></div>",
];

/** The colour of a kind of section, everywhere it appears. Depends only on its name. */
export function sectionHue(type: string): DayMark["hue"] {
  let hash = 0;
  for (let i = 0; i < type.length; i++) hash = (hash * 31 + type.charCodeAt(i)) | 0;
  const degrees = ((hash % 360) + 360) % 360;
  return Math.floor(degrees / 45) as DayMark["hue"];
}
