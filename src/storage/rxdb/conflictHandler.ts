import { defaultConflictHandler, type RxConflictHandler } from "rxdb/plugins/core";
import { mergeNotes } from "../../utils/mergeNotes";
import { extractSectionTypes } from "../../utils/sectionTypes";
import { isSameWeather } from "../../utils/weather";
import type { NoteDocType } from "./schemas";

const textOf = (note: NoteDocType) => (note.isDeleted ? "" : note.content);
const timeOf = (note: NoteDocType) => Date.parse(note.updatedAt) || 0;

/** Runs when the server has another version of a note than the one edited here. */
export const noteConflictHandler: RxConflictHandler<NoteDocType> = {
  isEqual: defaultConflictHandler.isEqual,

  async resolve({ assumedMasterState: assumed, newDocumentState: mine, realMasterState: theirs }) {
    // If the server version is older, it was not made from the assumed one.
    // Text it lacks would then look deleted.
    const base = assumed && timeOf(assumed) <= timeOf(theirs) ? assumed : null;

    const content = mergeNotes(base && textOf(base), textOf(mine), textOf(theirs));
    const isDeleted = content === "" && (mine.isDeleted || theirs.isDeleted);
    const theirWeather = base ? theirs.weather : (theirs.weather ?? mine.weather);
    const weather = base && isSameWeather(theirs.weather, base.weather) ? mine.weather : theirWeather;

    // Without a common version, upload even an equal text: only an accepted upload
    // shows that a note the server refused before is now there (see UnsentNotes).
    if (
      base &&
      content === textOf(theirs) &&
      isDeleted === theirs.isDeleted &&
      isSameWeather(weather, theirs.weather)
    ) {
      return theirs;
    }
    return {
      ...theirs,
      // A deleted note keeps its text, so that it can be restored
      ...(!isDeleted && { content, sectionTypes: extractSectionTypes(content), weather, _deleted: false }),
      isDeleted,
      // Uploads are guarded by this time, so no other version may have it
      updatedAt: new Date(Math.max(Date.now(), timeOf(mine) + 1, timeOf(theirs) + 1)).toISOString(),
    };
  },
};
