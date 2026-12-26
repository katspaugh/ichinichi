import { BehaviorSubject, type Observable } from "rxjs";
import { STORAGE_PREFIX } from "../utils/constants";
import { reportError } from "../utils/errorReporter";
import { parseStringArray } from "./parsers";

/**
 * Dates of local notes that the server did not accept because it has a version
 * this device cannot decrypt. RxDB has no such state: it takes these notes for
 * uploaded and would let the server version replace them.
 */
export interface UnsentNotes {
  has(date: string): boolean;
  add(date: string): void;
  remove(date: string): void;
  count$: Observable<number>;
}

export function createUnsentNotes(userId: string): UnsentNotes {
  const key = `${STORAGE_PREFIX}unsent_notes_v1_${userId}`;
  // Used alone only where there is no localStorage
  let dates = new Set<string>();

  // Read every time: another tab may have changed it
  function load(): Set<string> {
    if (typeof localStorage === "undefined") return dates;
    try {
      const raw = localStorage.getItem(key);
      dates = new Set(raw === null ? [] : parseStringArray(JSON.parse(raw)));
    } catch (error) {
      reportError("unsentNotes.load", error);
    }
    return dates;
  }

  const count$ = new BehaviorSubject(load().size);

  function save(next: Set<string>) {
    dates = next;
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(key, JSON.stringify([...next]));
      }
    } catch (error) {
      reportError("unsentNotes.save", error);
    }
    count$.next(next.size);
  }

  return {
    has: (date) => load().has(date),
    add(date) {
      if (!load().has(date)) save(new Set([...dates, date]));
    },
    remove(date) {
      if (load().has(date)) save(new Set([...dates].filter((d) => d !== date)));
    },
    count$,
  };
}
