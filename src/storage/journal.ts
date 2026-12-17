import { parseJournalId } from "./parsers";
import { reportError } from "../utils/errorReporter";

// Keep the active profile's RxDB name. Never enumerate other users' databases.
export function previousJournal(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem("sb-qwoliodtvhxxyrhqysnd-auth-token");
    return raw ? parseJournalId(JSON.parse(raw)) : null;
  } catch (error) {
    reportError("journal.previous", error);
    return null;
  }
}

const preference = "ichinichi_original_local";
export function currentJournal(): string {
  const previous = previousJournal();
  return previous && localStorage.getItem(preference) !== "1"
    ? previous
    : "local";
}

export function switchJournal() {
  localStorage.setItem(preference, currentJournal() === "local" ? "0" : "1");
  window.location.reload();
}
