import { useRef, useState } from "react";
import { useNoteRepositoryContext } from "../contexts/noteRepositoryContext";
import { makeBackup, readBackup, restoreBackup } from "../storage/backup";
import { downloadBlob } from "../services/exportNotes";
import { reportError } from "../utils/errorReporter";

function amount(count: number, noun: string) {
  return count + " " + noun + (count === 1 ? "" : "s");
}

export function useBackup() {
  const { db, hasEdits, isSaving, recovering } = useNoteRepositoryContext();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const disabled = busy || recovering || !db || hasEdits || isSaving;
  async function run(file?: File) {
    if (!db || disabled) return;
    setBusy(true);
    setMessage(file ? "Checking backup…" : "Preparing backup…");
    let writing = false;
    try {
      if (!file) {
        const { file: backup, missing, count } = await makeBackup(db);
        const warning = missing
          ? " Images unavailable on this device: " + missing + "."
          : "";
        if (missing && !window.confirm(warning + " Save a partial backup?")) {
          setMessage("Backup cancelled.");
          return;
        }
        downloadBlob(
          backup,
          "ichinichi-" + new Date().toISOString().slice(0, 10) + ".ichinichi",
        );
        setMessage(
          "Backup prepared for " + amount(count, "note") + "." + warning,
        );
        return;
      }
      const data = await readBackup(file);
      const warning = data.missing
        ? " Missing images: " + data.missing + "."
        : "";
      if (
        !window.confirm(
          "Restore from " +
            amount(data.notes.length, "note") +
            " and " +
            amount(data.blobs.size, "image") +
            "? Existing dates will be kept. Missing images can be filled in." +
            warning,
        )
      ) {
        setMessage("Restore cancelled.");
        return;
      }
      writing = true;
      setMessage("Restoring…");
      const result = await restoreBackup(db, data);
      setMessage(
        "Added " +
          amount(result.added, "note") +
          " and " +
          amount(result.restoredImages, "image") +
          ". Kept " +
          amount(result.skipped, "existing date") +
          "." +
          warning,
      );
    } catch (error) {
      reportError("journal.backup", error);
      setMessage(
        !file
          ? "Backup failed. Keep this browser’s data intact."
          : writing
            ? "Restore stopped. Some entries may have been added. Check free space and retry."
            : "Invalid or incomplete backup. Nothing was changed.",
      );
    } finally {
      setBusy(false);
    }
  }
  return { disabled, message, input, run };
}
