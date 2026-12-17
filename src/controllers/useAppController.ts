import { useUrlState } from "../hooks/useUrlState";
import type { RefObject } from "react";
import type { UseAuthReturn } from "../hooks/useAuth";
import { useAppMode } from "../hooks/useAppMode";
import { useActiveVault } from "../hooks/useActiveVault";
import { useNoteRepository } from "../hooks/useNoteRepository";

export function useAppController({
  auth,
  pendingPassword,
}: {
  auth: UseAuthReturn;
  pendingPassword: RefObject<string | null>;
}) {
  const appMode = useAppMode({
    authState: auth.authState,
    hasJournal: !!auth.journalId,
  });
  const routing = useUrlState({
    authState: auth.authState,
    mode: appMode.mode,
  });
  const { date, year } = routing;
  const activeNoteDate = date;

  const activeVault = useActiveVault({
    auth,
    pendingPassword,
    mode: appMode.mode,
    setMode: appMode.setMode,
  });
  const notes = useNoteRepository({
    mode: appMode.mode,
    journalId: auth.journalId,
    vaultKey: activeVault.vaultKey,
    keyring: activeVault.keyring,
    activeKeyId: auth.journalId && !auth.user ? null : activeVault.activeKeyId,
    date: activeNoteDate,
    year,
  });

  return {
    routing,
    auth,
    appMode,
    activeVault,
    notes,
  };
}
