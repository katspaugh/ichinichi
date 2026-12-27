import { STORAGE_PREFIX } from "../utils/constants";
import { reportError } from "../utils/errorReporter";
import { parseUnsavedEdit } from "./parsers";

/** `content` was made from `base`, which is the last text known to be stored. */
export interface UnsavedEdit {
  date: string;
  content: string;
  base: string;
}

/**
 * Note edits that are not in the database yet. A closing page does not wait for
 * the database, but localStorage is written at once. What is left there is
 * stored at the next start.
 */
export interface UnsavedEdits {
  keep(edit: UnsavedEdit): void;
  /** The database has this edit now. */
  stored(edit: UnsavedEdit): void;
}

// Every tab has its own entries, because each knows only its own base
const TAB_ID = Math.random().toString(36).slice(2);

const prefixOf = (journal: string) => `${STORAGE_PREFIX}unsaved_edit_v1_${journal}_`;

export function createUnsavedEdits(journal: string): UnsavedEdits {
  const edits = new Map<string, UnsavedEdit>();
  const keyOf = (date: string) => `${prefixOf(journal)}${date}_${TAB_ID}`;

  function write(edit: UnsavedEdit) {
    edits.set(edit.date, edit);
    try {
      localStorage.setItem(keyOf(edit.date), JSON.stringify(edit));
    } catch (error) {
      reportError("unsavedEdits.write", error);
    }
  }

  return {
    // The edit before may still be on its way to the database. Until it is
    // there, the older base stays, or its text would later look deleted.
    keep: (edit) => write({ ...edit, base: edits.get(edit.date)?.base ?? edit.base }),
    stored({ date, content }) {
      const last = edits.get(date);
      if (!last) return;
      if (last.content !== content) {
        write({ ...last, base: content });
        return;
      }
      edits.delete(date);
      try {
        localStorage.removeItem(keyOf(date));
      } catch (error) {
        reportError("unsavedEdits.remove", error);
      }
    },
  };
}

/** Stores what the last page could not. `save` returns whether it worked. */
export async function restoreUnsavedEdits(
  journal: string,
  save: (edit: UnsavedEdit) => Promise<boolean>,
): Promise<void> {
  let keys: string[] = [];
  try {
    keys = Object.keys(localStorage).filter((key) => key.startsWith(prefixOf(journal)));
  } catch (error) {
    reportError("unsavedEdits.list", error);
  }
  for (const key of keys) {
    try {
      const edit = parseUnsavedEdit(JSON.parse(localStorage.getItem(key) ?? "null"));
      if (edit && (await save(edit))) localStorage.removeItem(key);
    } catch (error) {
      // Opening the journal matters more; the edit stays for the next start
      reportError("unsavedEdits.restore", error);
    }
  }
}
