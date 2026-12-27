import { Option, Schema } from "effect";
import { sealedSetting } from "../../platform/sealed";
import { readSetting } from "../../platform/storage";

const Names = Schema.Array(Schema.String);

export const pinnedHabits = sealedSetting("pinned-habits", Names);

/**
 * The current app keeps its list here, readable. It is only read: that app still uses
 * it, and moving a user over must not delete what it has.
 */
const OLD = "dailynote_pinned_habits_v1";
export const readOld = () =>
  Option.getOrElse(
    Schema.decodeUnknownOption(Schema.fromJsonString(Names))(readSetting(OLD)),
    () => [],
  );
