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
  /**
   * The note with an entry that is still being written, or null. Only needed if
   * the browser ends the page while it is in the background.
   */
  setDraft(edit: UnsavedEdit | null): void;
}

// Every tab has its own entries, because each knows only its own base
const TAB_ID = Math.random().toString(36).slice(2);

const prefixOf = (journal: string) => `${STORAGE_PREFIX}unsaved_edit_v1_${journal}_`;

export function createUnsavedEdits(journal: string): UnsavedEdits {
  const edits = new Map<string, UnsavedEdit>();
  const keyOf = (name: string) => `${prefixOf(journal)}${name}_${TAB_ID}`;

  function put(key: string, edit: UnsavedEdit | null) {
    try {
      if (edit) localStorage.setItem(key, JSON.stringify(edit));
      else localStorage.removeItem(key);
    } catch (error) {
      reportError("unsavedEdits.put", error);
    }
  }

  function write(edit: UnsavedEdit) {
    edits.set(edit.date, edit);
    put(keyOf(edit.date), edit);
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
      put(keyOf(date), null);
    },
    setDraft: (edit) => put(keyOf("draft"), edit),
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
      const raw = localStorage.getItem(key);
      const edit = parseUnsavedEdit(JSON.parse(raw ?? "null"));
      if (!edit || !(await save(edit))) continue;
      // Its tab may still be open and have written newer text meanwhile
      if (localStorage.getItem(key) === raw) localStorage.removeItem(key);
    } catch (error) {
      // Opening the journal matters more; the edit stays for the next start
      reportError("unsavedEdits.restore", error);
    }
  }
}
