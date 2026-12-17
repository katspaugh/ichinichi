import { useState } from "react";
import { useUrlState } from "../hooks/useUrlState";
import { useNoteRepository } from "../hooks/useNoteRepository";
import { useLocalVault } from "../hooks/useLocalVault";
import {
  bootstrapLocalVault,
  getHasLocalVault,
  unlockLocalVault,
} from "../services/vaultService";
import {
  currentJournal,
  previousJournal,
  switchJournal,
} from "../storage/journal";
import { AUTH_HAS_LOGGED_IN_KEY, STORAGE_PREFIX } from "../utils/constants";
import { reportError } from "../utils/errorReporter";

const syncNoticeKey = STORAGE_PREFIX + "sync_ended_seen_v1";
const vaultService = {
  bootstrapLocalVault,
  getHasLocalVault,
  unlockLocalVault,
};

export function useAppController() {
  const [journal] = useState(currentJournal);
  const [previous] = useState(previousJournal);
  const usedCloud =
    !!previous ||
    (typeof window !== "undefined" &&
      localStorage.getItem(AUTH_HAS_LOGGED_IN_KEY) === "1");
  const [showSyncNotice, setShowSyncNotice] = useState(
    () => usedCloud && localStorage.getItem(syncNoticeKey) !== "1",
  );
  function dismissSyncNotice() {
    setShowSyncNotice(false);
    try {
      localStorage.setItem(syncNoticeKey, "1");
    } catch (error) {
      reportError("syncNotice.dismiss", error);
    }
  }
  const routing = useUrlState(usedCloud);
  const vault = useLocalVault({ vaultService });
  const notes = useNoteRepository({
    journal,
    vaultKey: vault.vaultKey,
    date: routing.date,
    year: routing.year,
  });
  return {
    routing,
    showSyncNotice,
    dismissSyncNotice,
    notes,
    vault,
    journal,
    switchJournal: previous ? switchJournal : undefined,
  };
}
