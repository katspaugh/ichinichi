import type { StoreError } from "@ichinichi/contracts";
import { Layer } from "effect";
import { createElement } from "react";
import { webLock } from "../../platform/webLocks";
import { useActor, useService } from "../../platform/runtime";
import type { AppServices, Feature } from "../../ui/feature";
import { AccountButton } from "./AccountButton";
import { AccountDialog } from "./AccountDialog";
import { Accounts, layer as accountsLayer } from "./accounts";
import { AccountSection } from "./AccountSection";
import { takeLink } from "./link";
import { noOldAccounts, type OldAccounts } from "./oldAccounts";
import { layer as pageLayer } from "./page";
import { layer as passwordsLayer } from "./passwords";
import { layer as serverLayer, readSettings } from "./server";

export { ActiveJournal, DeviceJournals, storage } from "./journals";
export { WrongCredentials } from "./errors";
export { OldAccounts } from "./oldAccounts";
export { DeviceRegistry } from "./registry";

const settings = readSettings(import.meta.env);

/**
 * Sign-in and sync. In a build that has no server there is nothing to see of it.
 * `oldAccounts`: those of the old app are on another server. Whoever signs in with one gets
 * an account here, and the notes come along.
 */
export const account = (
  oldAccounts: Layer.Layer<OldAccounts, StoreError, AppServices> | null,
): Feature =>
  settings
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
              oldAccounts ?? noOldAccounts,
            ),
          ),
        ),
        HeaderAction: AccountButton,
        SettingsSection: AccountSection,
        Overlay: () => createElement(AccountDialog, { hasOldAccounts: oldAccounts !== null }),
      }
    : { name: "account" };

/** Opens the sign-in. Null if somebody is signed in, or if there are no accounts. */
export type UseSignIn = () => (() => void) | null;

export const useSignIn: UseSignIn = settings
  ? function useSignIn() {
      const [{ scene }, send] = useActor(useService(Accounts));
      return scene._tag === "SignedOut" ? () => send({ _tag: "Opened" }) : null;
    }
  : () => null;
