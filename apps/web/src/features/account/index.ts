import { Layer } from "effect";
import { webLock } from "../../platform/webLocks";
import type { Feature } from "../../ui/feature";
import { AccountButton } from "./AccountButton";
import { AccountDialog } from "./AccountDialog";
import { layer as accountsLayer } from "./accounts";
import { AccountSection } from "./AccountSection";
import { takeLink } from "./link";
import { layer as pageLayer } from "./page";
import { layer as passwordsLayer } from "./passwords";
import { layer as serverLayer, readSettings } from "./server";

export { ActiveJournal, DeviceJournals, storage } from "./journals";
export { DeviceRegistry } from "./registry";

const settings = readSettings(import.meta.env);

/** Sign-in and sync. In a build that has no server there is nothing to see of it. */
export const account: Feature = settings
  ? {
      name: "account",
      layer: accountsLayer.pipe(
        Layer.provide(
          Layer.mergeAll(
            // Now, before the address of the page is changed.
            pageLayer(takeLink()),
            passwordsLayer,
            serverLayer(settings),
            webLock("ichinichi-sync"),
          ),
        ),
      ),
      HeaderAction: AccountButton,
      SettingsSection: AccountSection,
      Overlay: AccountDialog,
    }
  : { name: "account" };
