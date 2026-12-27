import {
  defer,
  distinctUntilChanged,
  EMPTY,
  fromEvent,
  map,
  merge,
  startWith,
  Subject,
  type Observable,
} from "rxjs";
import { STORAGE_PREFIX } from "../utils/constants";
import { reportError } from "../utils/errorReporter";
import { parseStringArray } from "./parsers";

/**
 * Dates of local notes that the server did not accept because it has a version
 * this device cannot decrypt. RxDB has no such state: it takes these notes for
 * uploaded and would let the server version replace them.
 */
export interface UnsentNotes {
  dates(): string[];
  has(date: string): boolean;
  add(date: string): void;
  remove(date: string): void;
  /** Also follows changes made in other tabs. */
  count$: Observable<number>;
}

export function createUnsentNotes(userId: string): UnsentNotes {
  const key = `${STORAGE_PREFIX}unsent_notes_v1_${userId}`;
  const changed$ = new Subject<void>();
  let dates = new Set<string>();
  // False if there is no localStorage or it is full. Then `dates` is all there is.
  let isStored = typeof localStorage !== "undefined";

  // Read every time: another tab may have changed it
  function load(): Set<string> {
    if (!isStored) return dates;
    try {
      const raw = localStorage.getItem(key);
      dates = new Set(raw === null ? [] : parseStringArray(JSON.parse(raw)));
    } catch (error) {
      reportError("unsentNotes.load", error);
    }
    return dates;
  }

  function save(next: Set<string>) {
    dates = next;
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(key, JSON.stringify([...next]));
        isStored = true;
      }
    } catch (error) {
      isStored = false;
      reportError("unsentNotes.save", error);
    }
    changed$.next();
  }

  return {
    dates: () => [...load()],
    has: (date) => load().has(date),
    add: (date) => save(new Set([...load(), date])),
    remove(date) {
      if (load().has(date)) save(new Set([...dates].filter((d) => d !== date)));
    },
    count$: defer(() =>
      merge(changed$, typeof window === "undefined" ? EMPTY : fromEvent(window, "storage")).pipe(
        startWith(null),
        map(() => load().size),
        distinctUntilChanged(),
      ),
    ),
  };
}
