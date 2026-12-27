/**
 * The header of a section, such as `+run`, and an empty line to write in. For habit
 * chips, with `addToNewEntry`. `type` is one that `sectionTypes` finds in notes.
 */
export const newSection = (type: string): ReadonlyArray<string> => [
  `<div data-section-type="${type}">+${type}</div>`,
  "<div><br></div>",
];
