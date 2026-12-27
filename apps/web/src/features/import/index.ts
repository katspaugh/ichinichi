import type { OldServer } from "@ichinichi/legacy-import";
import type { Feature } from "../../ui/feature";
import { ImportDialog, ImportSettings } from "./ImportDialog";
import { Importer } from "./service";

/** `server` is where the old app keeps accounts. Without it, only this device is searched. */
export const importNotes = (server: OldServer | null): Feature => ({
  name: "import",
  layer: Importer.layer(server),
  SettingsSection: ImportSettings,
  Overlay: ImportDialog,
});

/** The security policy in `public/_headers` lets the page reach any `*.supabase.co`. */
const { VITE_OLD_SUPABASE_URL: url, VITE_OLD_SUPABASE_PUB_KEY: publicKey } = import.meta.env;

export const oldServer: OldServer | null = url && publicKey ? { url, publicKey } : null;
