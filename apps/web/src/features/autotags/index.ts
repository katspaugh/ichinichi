import type { Feature } from "../../ui/feature";
import { AutoTagsSettings } from "./AutoTagsSettings";
import { AutoTags } from "./service";

export { AutoTags };
export { tagsOf } from "./machine";

export const autotags: Feature = {
  name: "autotags",
  layer: AutoTags.layer,
  SettingsSection: AutoTagsSettings,
};
