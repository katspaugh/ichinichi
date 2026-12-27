import type { Feature } from "../../ui/feature";
import { ExportSettings } from "./ExportSettings";
import { Export } from "./service";

export const exporting: Feature = {
  name: "export",
  layer: Export.layer,
  SettingsSection: ExportSettings,
};
