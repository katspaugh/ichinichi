import type { OldServer } from "@ichinichi/legacy-import";
import { Effect, Layer } from "effect";
import { createElement } from "react";
import type { Feature } from "../../ui/feature";
import { OldAccounts, type UseSignIn } from "../account";
import { ImportDialog, ImportSettings } from "./ImportDialog";
import { Importer } from "./service";

/**
 * `server` is where the old app keeps accounts. Without it, only this device is searched.
 * With `useSignIn`, people who had an account are led there instead of to a form here.
 */
export function importNotes(server: OldServer | null, useSignIn: UseSignIn = () => null) {
  // One for both: a layer is built once in an app.
  const importer = Importer.layer(server);
  const feature: Feature = {
    name: "import",
    layer: importer,
    SettingsSection: ImportSettings,
    Overlay: () => createElement(ImportDialog, { useSignIn }),
  };
  const accounts = Layer.effect(
    OldAccounts,
    Effect.map(Importer, (built) => built.accounts),
  ).pipe(Layer.provide(importer));
  return { feature, oldAccounts: server && accounts };
}

/** The security policy in `public/_headers` lets the page reach any `*.supabase.co`. */
const { VITE_OLD_SUPABASE_URL: url, VITE_OLD_SUPABASE_PUB_KEY: publicKey } = import.meta.env;

export const oldServer: OldServer | null = url && publicKey ? { url, publicKey } : null;
