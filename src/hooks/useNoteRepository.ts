import { recoverLegacy } from "../storage/recoverLegacy";
import { useCallback, useEffect, useMemo, useReducer, useRef } from "react";
import type { RepositoryError } from "../domain/errors";
import type { NoteRepository } from "../storage/noteRepository";
import type { ImageRepository } from "../storage/imageRepository";
import type { AppDatabase } from "../storage/rxdb/database";
import { createAppDatabase } from "../storage/rxdb/database";
import { RxDBNoteRepository } from "../storage/rxdb/noteRepository";
import { RxDBImageRepository } from "../storage/rxdb/imageRepository";
import type { Note, SavedWeather } from "../types";
import { useAutoTagIndex } from "./useAutoTagIndex";
import type { AutoTagStatus } from "../types/autoTags";
import type { NoteSections } from "../utils/habits";
import { reportError } from "../utils/errorReporter";
import { isContentEmpty } from "../utils/sanitize";

interface UseNoteRepositoryProps {
  journal: string;
  vaultKey: CryptoKey | null;
  date: string | null;
  year: number;
}

export interface UseNoteRepositoryReturn {
  repository: NoteRepository | null;
  imageRepository: ImageRepository | null;
  db: AppDatabase | null;
  recoveryWarning: boolean;
  recovering: boolean;
  content: string;
  setContent: (content: string) => void;
  hasEdits: boolean;
  isSaving: boolean;
  hasNote: (date: string) => boolean;
  noteDates: Set<string>;
  /** Section types per note date for the current year (habit tracking). */
  noteSections: NoteSections;
  autoTagStatus: AutoTagStatus;
  retryAutoTags: () => void;
  refreshNoteDates: (options?: { immediate?: boolean }) => void;
  isDecrypting: boolean;
  isContentReady: boolean;
  isOfflineStub: boolean;
  isSoftDeleted: boolean;
  /** Date whose note had no content when first loaded (backfill latch). */
  emptyNoteDate: string | null;
  restoreNote: () => void;
  noteError: RepositoryError | null;
  repositoryVersion: number;
  invalidateRepository: () => void;
  weather: SavedWeather | null;
  setWeather: (weather: SavedWeather | null) => void;
}

// ---------------------------------------------------------------------------
// Phase-gated reducer
// ---------------------------------------------------------------------------

type Phase =
  | "idle" // No database yet
  | "opening" // Creating/opening the database
  | "ready";

export interface NoteRepoState {
  phase: Phase;
  // Inputs (mirrored from props for reducer access)
  vaultKey: CryptoKey | null;
  date: string | null;
  year: number;
  // Database & repos
  db: AppDatabase | null;
  recovery: "pending" | "complete" | "partial";
  // Note content
  note: Note | null;
  noteLoading: boolean;
  noteError: RepositoryError | null;
  // Date whose note had no content when it first loaded (backfill latch).
  // Stays set while the user types so autosave doesn't lock the editor.
  emptyNoteDate: string | null;
  // Weather
  weather: SavedWeather | null;
  // Local editing
  localContent: string;
  hasEdits: boolean;
  isSaving: boolean;
  // Note dates (+ the section types each note carries)
  noteDates: Set<string>;
  noteSections: NoteSections;
  // Soft delete
  isSoftDeleted: boolean;
  // Version
  repositoryVersion: number;
}

export type NoteRepoAction =
  | {
      type: "INPUTS_CHANGED";
      vaultKey: CryptoKey | null;
      date: string | null;
      year: number;
    }
  | { type: "DB_OPENED"; db: AppDatabase }
  | { type: "DB_FAILED" }
  | { type: "RECOVERED"; complete: boolean }
  | {
      type: "NOTE_DOC_CHANGED";
      note: Note | null;
      isSoftDeleted: boolean;
      noteIsEmpty: boolean;
    }
  | { type: "NOTE_ERROR"; error: RepositoryError }
  | { type: "NOTE_DATES_CHANGED"; dates: Set<string>; sections: NoteSections }
  | { type: "CONTENT_EDITED"; content: string }
  | { type: "SAVE_STARTED" }
  | {
      type: "SAVE_COMPLETED";
      date: string;
      content: string;
      error?: RepositoryError | null;
    }
  | { type: "DATE_CHANGED_FLUSH" }
  | { type: "WEATHER_CHANGED"; weather: SavedWeather | null }
  | { type: "INVALIDATE_REPOSITORY" };

const initialState: NoteRepoState = {
  phase: "opening",
  vaultKey: null,
  date: null,
  year: new Date().getFullYear(),
  db: null,
  recovery: "pending",
  note: null,
  noteLoading: true,
  noteError: null,
  emptyNoteDate: null,
  weather: null,
  localContent: "",
  hasEdits: false,
  isSaving: false,
  noteDates: new Set(),
  noteSections: new Map(),
  isSoftDeleted: false,
  repositoryVersion: 0,
};

export function noteRepoReducer(
  state: NoteRepoState,
  action: NoteRepoAction,
): NoteRepoState {
  switch (action.type) {
    case "INPUTS_CHANGED": {
      const dateChanged = action.date !== state.date;
      let next: NoteRepoState = {
        ...state,
        vaultKey: action.vaultKey,
        date: action.date,
        year: action.year,
      };

      // Date changed: reset editing state, clear content.
      // The note subscription (Effect 4) will populate localContent
      // once the new date's document is loaded.
      if (dateChanged) {
        next = {
          ...next,
          hasEdits: false,
          localContent: "",
          note: null,
          noteLoading: true,
          noteError: null,
          emptyNoteDate: null,
        };
      }

      return next;
    }

    case "DB_OPENED": {
      const next: NoteRepoState = {
        ...state,
        phase: "ready",
        db: action.db,
      };
      return next;
    }

    case "RECOVERED":
      return { ...state, recovery: action.complete ? "complete" : "partial" };

    case "DB_FAILED":
      return {
        ...state,
        phase: "idle",
        noteError: {
          type: "IO",
          message: "Could not open this browser’s journal.",
        },
      };

    case "NOTE_DOC_CHANGED": {
      const next: NoteRepoState = {
        ...state,
        note: action.note,
        noteLoading: false,
        weather: action.note?.weather ?? null,
        isSoftDeleted: action.isSoftDeleted,
        // Latch emptiness on the first load for this date only — later
        // emissions reflect the user's own edits, not the stored note.
        emptyNoteDate: state.noteLoading
          ? action.noteIsEmpty
            ? state.date
            : null
          : state.emptyNoteDate,
      };
      // Sync local content from note when not editing.
      // Keep previous content when note is null (re-subscribe / query initializing)
      // to avoid blanking the editor during RxDB subscription churn.
      // Skip if content hasn't changed to avoid editor innerHTML resets
      // that cause cursor jumps and flicker.
      if (
        !state.hasEdits &&
        action.note &&
        action.note.content !== state.localContent
      ) {
        next.localContent = action.note.content;
      }
      return next;
    }

    case "NOTE_ERROR":
      return { ...state, noteError: action.error };

    case "NOTE_DATES_CHANGED":
      return {
        ...state,
        noteDates: action.dates,
        noteSections: action.sections,
      };

    case "CONTENT_EDITED":
      return { ...state, localContent: action.content, hasEdits: true };

    case "SAVE_STARTED":
      return { ...state, isSaving: true };

    case "SAVE_COMPLETED":
      if (state.date !== action.date || state.localContent !== action.content) {
        return { ...state, isSaving: false };
      }
      return {
        ...state,
        isSaving: false,
        hasEdits: action.error ? state.hasEdits : false,
        noteError: action.error ?? null,
      };

    case "DATE_CHANGED_FLUSH":
      return { ...state, hasEdits: false };

    case "WEATHER_CHANGED":
      return { ...state, weather: action.weather };

    case "INVALIDATE_REPOSITORY":
      return { ...state, repositoryVersion: state.repositoryVersion + 1 };
  }
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

const SAVE_DEBOUNCE_MS = 500;

function useFlushOnLeave(flush: () => void, date: string | null) {
  useEffect(() => {
    const hide = () => {
      if (document.hidden) flush();
    };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [flush, date]);
}

export function useNoteRepository({
  journal,
  vaultKey,
  date,
  year,
}: UseNoteRepositoryProps): UseNoteRepositoryReturn {
  const [state, dispatch] = useReducer(noteRepoReducer, initialState);

  const weatherRef = useRef(state.weather);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSaveRef = useRef<{ date: string; content: string } | null>(null);

  // Propagate routing and the local key into the reducer.
  useEffect(() => {
    dispatch({
      type: "INPUTS_CHANGED",
      vaultKey,
      date,
      year,
    });
  }, [vaultKey, date, year]);

  // Open the selected journal without waiting for legacy keys.
  useEffect(() => {
    if (state.phase !== "opening") return;

    let cancelled = false;

    void (async () => {
      try {
        const newDb = await createAppDatabase(journal);
        if (cancelled) return;
        dispatch({ type: "DB_OPENED", db: newDb });
      } catch (error) {
        reportError("useNoteRepository.openDb", error);
        if (!cancelled) dispatch({ type: "DB_FAILED" });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [state.phase, journal]);

  useEffect(() => {
    if (state.phase !== "ready" || !state.db || !vaultKey) return;
    let cancelled = false;
    void recoverLegacy(state.db, vaultKey, journal !== "local")
      .then((complete) => {
        if (!cancelled) dispatch({ type: "RECOVERED", complete });
      })
      .catch((error) => {
        reportError("journal.recoverLegacy", error);
        if (!cancelled) dispatch({ type: "RECOVERED", complete: false });
      });
    return () => {
      cancelled = true;
    };
  }, [state.phase, state.db, vaultKey, journal]);

  // --- Subscribe to note document (content + soft-delete) ---
  useEffect(() => {
    if (!state.db || !state.date) {
      // Only mark "no note" when we have a DB but no date selected.
      // When db is null we're still opening — keep noteLoading true so
      // isEditable stays false and auto-focus doesn't fire on empty content.
      if (state.db && !state.date) {
        dispatch({
          type: "NOTE_DOC_CHANGED",
          note: null,
          isSoftDeleted: false,
          noteIsEmpty: true,
        });
      }
      return;
    }

    // Track last emitted content to avoid redundant dispatches that cause
    // the editor to re-run its content sync effect (innerHTML reset + cursor jump).
    let lastContent: string | null = null;
    let lastIsDeleted: boolean | null = null;

    const subscription = state.db.notes
      .findOne(state.date)
      .$.subscribe((doc) => {
        const content = doc && !doc.isDeleted ? doc.content : null;
        const isDeleted = doc?.isDeleted ?? false;

        // Skip dispatch if nothing changed — prevents editor flicker
        if (content === lastContent && isDeleted === lastIsDeleted) return;
        lastContent = content;
        lastIsDeleted = isDeleted;

        if (!doc) {
          dispatch({
            type: "NOTE_DOC_CHANGED",
            note: null,
            isSoftDeleted: false,
            noteIsEmpty: true,
          });
        } else if (doc.isDeleted) {
          // Deleted notes are restorable, not backfillable
          dispatch({
            type: "NOTE_DOC_CHANGED",
            note: null,
            isSoftDeleted: true,
            noteIsEmpty: false,
          });
        } else {
          dispatch({
            type: "NOTE_DOC_CHANGED",
            note: {
              date: doc.date,
              content: doc.content,
              updatedAt: doc.updatedAt,
              weather: doc.weather ?? undefined,
            },
            isSoftDeleted: false,
            noteIsEmpty: isContentEmpty(doc.content),
          });
        }
      });

    return () => {
      subscription.unsubscribe();
    };
  }, [state.db, state.date]);

  // --- Subscribe to note dates ---
  useEffect(() => {
    if (!state.db) {
      dispatch({
        type: "NOTE_DATES_CHANGED",
        dates: new Set(),
        sections: new Map(),
      });
      return;
    }

    const subscription = state.db.notes
      .find({ selector: { isDeleted: { $eq: false } } })
      .$.subscribe((docs) => {
        const yearSuffix = `-${state.year}`;
        const dates = new Set<string>();
        const sections = new Map<string, string[]>();
        for (const doc of docs) {
          if (!doc.date.endsWith(yearSuffix)) continue;
          dates.add(doc.date);
          const types = doc.sectionTypes;
          if (types && types.length > 0) sections.set(doc.date, [...types]);
        }
        dispatch({ type: "NOTE_DATES_CHANGED", dates, sections });
      });

    return () => {
      subscription.unsubscribe();
    };
  }, [state.db, state.year]);

  const autoTags = useAutoTagIndex(
    state.db,
    state.year,
    state.noteSections,
    state.vaultKey,
  );

  // --- Repositories (derived from db) ---
  const repository = useMemo<NoteRepository | null>(
    () => (state.db ? new RxDBNoteRepository(state.db) : null),
    [state.db],
  );
  const imageRepository = useMemo(
    () => (state.db ? new RxDBImageRepository(state.db) : null),
    [state.db],
  );

  const flush = useCallback(() => {
    const pending = pendingSaveRef.current;
    if (!pending || !repository) return;
    pendingSaveRef.current = null;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = null;
    dispatch({ type: "SAVE_STARTED" });
    void repository
      .save(pending.date, pending.content, weatherRef.current)
      .then((result) => {
        if (!result.ok) reportError("journal.flush", result.error);
        dispatch({
          type: "SAVE_COMPLETED",
          date: pending.date,
          content: pending.content,
          error: result.ok ? null : result.error,
        });
      });
  }, [repository]);
  useFlushOnLeave(flush, date);

  // --- Callbacks ---
  const setContent = useCallback(
    (newContent: string) => {
      dispatch({ type: "CONTENT_EDITED", content: newContent });

      if (!date || !repository) return;

      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
      }

      pendingSaveRef.current = { date, content: newContent };

      saveTimerRef.current = setTimeout(flush, SAVE_DEBOUNCE_MS);
    },
    [date, repository, flush],
  );

  const setWeather = useCallback(
    (w: SavedWeather | null) => {
      dispatch({ type: "WEATHER_CHANGED", weather: w });
      weatherRef.current = w;
      if (date && repository) {
        void repository.saveWeather?.(date, w);
      }
    },
    [date, repository],
  );

  const restoreNote = useCallback(() => {
    if (!date || !repository) return;
    void repository.restoreNote?.(date);
  }, [date, repository]);

  const invalidateRepository = useCallback(() => {
    dispatch({ type: "INVALIDATE_REPOSITORY" });
  }, []);

  const hasNote = useCallback(
    (checkDate: string): boolean => state.noteDates.has(checkDate),
    [state.noteDates],
  );

  const refreshNoteDates = useCallback(() => {
    // With RxDB reactive subscriptions, dates auto-update.
    // This is a no-op kept for interface compatibility.
  }, []);

  // --- Derived state ---
  const isDecrypting = state.noteLoading;
  const isContentReady = !state.noteLoading;
  const isOfflineStub = false;

  return {
    repository,
    imageRepository,
    db: state.db,
    recoveryWarning: state.recovery === "partial",
    recovering: !!vaultKey && state.recovery === "pending",
    content: state.localContent,
    setContent,
    hasEdits: state.hasEdits,
    isSaving: state.isSaving,
    hasNote,
    noteDates: state.noteDates,
    noteSections: autoTags.sections,
    autoTagStatus: autoTags.status,
    retryAutoTags: autoTags.retry,
    refreshNoteDates,
    isDecrypting,
    isContentReady,
    isOfflineStub,
    isSoftDeleted: state.isSoftDeleted,
    emptyNoteDate: state.emptyNoteDate,
    restoreNote,
    noteError: state.noteError,
    repositoryVersion: state.repositoryVersion,
    invalidateRepository,
    weather: state.weather,
    setWeather,
  };
}
