import { AUTH_HAS_LOGGED_IN_KEY, STORAGE_PREFIX } from "../utils/constants";
import { reportError } from "../utils/errorReporter";
import { parseJournalId, parseSessionJournal } from "./parsers";

export const JOURNAL_KEY = STORAGE_PREFIX + "journal_id_v1";
const signedOut = "signed-out";

// A cached journal selects local data only. It never authenticates cloud requests.
export function deviceJournal() {
  if (typeof window === "undefined") return null;
  return parseJournalId(localStorage.getItem(JOURNAL_KEY));
}

export function wasSignedOut() {
  return localStorage.getItem(JOURNAL_KEY) === signedOut;
}

export function selectJournal(id: string | null) {
  try {
    localStorage.setItem(JOURNAL_KEY, id ?? signedOut);
    if (id) localStorage.setItem(AUTH_HAS_LOGGED_IN_KEY, "1");
  } catch (error) {
    reportError("deviceJournal.select", error);
  }
}

// Capture the original session before the SDK can discard an expired token.
// Old account mappings also survive intentional sign-out, so never infer from them.
export function migrateSessionJournal(url?: string) {
  if (typeof window === "undefined") return;
  try {
    if (localStorage.getItem(JOURNAL_KEY) !== null) return;
    const project = url
      ? new URL(url).hostname.split(".")[0]
      : "qwoliodtvhxxyrhqysnd";
    const raw = localStorage.getItem("sb-" + project + "-auth-token");
    if (!raw) return;
    const id = parseSessionJournal(JSON.parse(raw));
    if (id) selectJournal(id);
  } catch (error) {
    reportError("deviceJournal.migrate", error);
  }
}
