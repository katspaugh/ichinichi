import type { Feature } from "../../ui/feature";
import { DeletedNote } from "./DeletedNote";
import { DeletedNotes } from "./service";

export const deleted: Feature = {
  name: "deleted",
  layer: DeletedNotes.layer,
  DayHeader: DeletedNote,
};
