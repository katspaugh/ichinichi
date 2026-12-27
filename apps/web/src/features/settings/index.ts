import type { Feature } from "../../ui/feature";
import { Links } from "./Links";
import { PageDialog } from "./PageDialog";
import { Pages } from "./service";

export const links: Feature = {
  name: "links",
  layer: Pages.layer,
  SettingsSection: Links,
  Overlay: PageDialog,
};
