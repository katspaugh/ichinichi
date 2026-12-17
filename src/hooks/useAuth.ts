import { useCallback, useEffect, useReducer } from "react";
import type { Session, User, AuthError } from "@supabase/supabase-js";
import { supabase } from "../services/supabase";
import {
  deviceJournal,
  JOURNAL_KEY,
  selectJournal,
  wasSignedOut,
} from "../storage/deviceJournal";
import { reportError } from "../utils/errorReporter";
import { AuthState } from "../types";
export { AuthState } from "../types";
export interface UseAuthReturn {
  session: Session | null;
  journalId: string | null;
  user: User | null;
  authState: AuthState;
  error: string | null;
  hashError: string | null;
  isBusy: boolean;
  isPasswordRecovery: boolean;
  signUp: (email: string, password: string) => void;
  signIn: (email: string, password: string) => void;
  signOut: () => Promise<void>;
  resetPassword: (email: string) => Promise<{ success: boolean }>;
  updatePassword: (password: string) => Promise<{ success: boolean }>;
  clearPasswordRecovery: () => void;
  clearHashError: () => void;
  clearError: () => void;
}

function requireCloud() {
  if (!supabase) throw new Error("Cloud sync is unavailable.");
  return supabase;
}

function formatAuthError(error: AuthError): string {
  if (error.message.includes("Invalid login credentials")) {
    return "Invalid email or password.";
  }
  if (error.message.includes("User already registered")) {
    return "An account with this email already exists.";
  }
  if (error.message.includes("Password should be at least")) {
    return "Password must be at least 6 characters.";
  }
  if (error.message.includes("Invalid email")) {
    return "Please enter a valid email address.";
  }
  return error.message;
}

type AuthPhase =
  | "bootstrapping"
  | "idle"
  | "signingIn"
  | "signingUp"
  | "signingOut";

type AuthEvent =
  | { type: "SESSION_CHANGED"; session: Session | null }
  | { type: "JOURNAL_CHANGED"; journalId: string | null }
  | { type: "SIGN_IN"; email: string; password: string }
  | { type: "SIGN_UP"; email: string; password: string }
  | { type: "SIGN_OUT" }
  | { type: "AUTH_ERROR"; message: string }
  | { type: "CLEAR_ERROR" }
  | { type: "PASSWORD_RECOVERY" }
  | { type: "CLEAR_PASSWORD_RECOVERY" }
  | { type: "HASH_ERROR"; message: string }
  | { type: "CLEAR_HASH_ERROR" };

interface AuthContext {
  phase: AuthPhase;
  session: Session | null;
  journalId: string | null;
  authState: AuthState;
  error: string | null;
  isBusy: boolean;
  signInInput: { email: string; password: string } | null;
  signUpInput: { email: string; password: string } | null;
  isPasswordRecovery: boolean;
  hashError: string | null;
}

const initialState: AuthContext = {
  phase: "bootstrapping",
  session: null,
  journalId: null,
  authState: AuthState.Loading,
  error: null,
  isBusy: false,
  signInInput: null,
  signUpInput: null,
  isPasswordRecovery: false,
  hashError: null,
};

function applySession(session: Session | null): Partial<AuthContext> {
  return {
    session,
    authState: session ? AuthState.SignedIn : AuthState.SignedOut,
  };
}

export function authReducer(state: AuthContext, event: AuthEvent): AuthContext {
  switch (event.type) {
    case "CLEAR_ERROR":
      return { ...state, error: null };

    case "AUTH_ERROR":
      return {
        ...state,
        error: event.message,
        isBusy: false,
        phase: state.phase === "bootstrapping" ? state.phase : "idle",
      };

    case "SESSION_CHANGED": {
      const sessionUpdate = {
        ...applySession(event.session),
        journalId: event.session?.user.id ?? state.journalId,
      };

      if (state.phase === "bootstrapping") {
        return {
          ...state,
          ...sessionUpdate,
          phase: "idle",
        };
      }

      if (
        state.phase === "signingIn" ||
        state.phase === "signingUp" ||
        state.phase === "signingOut"
      ) {
        return {
          ...state,
          ...sessionUpdate,
          phase: "idle",
          isBusy: false,
        };
      }

      return { ...state, ...sessionUpdate };
    }

    case "JOURNAL_CHANGED":
      if (event.journalId === state.journalId) return state;
      return {
        ...initialState,
        phase: "idle",
        journalId: event.journalId,
        authState: AuthState.SignedOut,
      };

    case "SIGN_IN":
      if (state.phase !== "idle") return state;
      return {
        ...state,
        phase: "signingIn",
        error: null,
        isBusy: true,
        signInInput: { email: event.email, password: event.password },
      };

    case "SIGN_UP":
      if (state.phase !== "idle") return state;
      return {
        ...state,
        phase: "signingUp",
        error: null,
        isBusy: true,
        signUpInput: { email: event.email, password: event.password },
      };

    case "SIGN_OUT":
      return {
        ...initialState,
        phase: "signingOut",
        authState: AuthState.SignedOut,
      };

    case "PASSWORD_RECOVERY":
      return { ...state, isPasswordRecovery: true };

    case "CLEAR_PASSWORD_RECOVERY":
      return { ...state, isPasswordRecovery: false };

    case "HASH_ERROR":
      return { ...state, hashError: event.message };

    case "CLEAR_HASH_ERROR":
      return { ...state, hashError: null };
  }
}

export function useAuth(): UseAuthReturn {
  const [state, dispatch] = useReducer(
    authReducer,
    initialState,
    (initial) => ({
      ...initial,
      journalId: deviceJournal(),
    }),
  );

  // Bootstrap: parse hash errors + getSession + onAuthStateChange
  useEffect(() => {
    const hash = window.location.hash;
    if (hash.includes("error_description=")) {
      const params = new URLSearchParams(hash.replace(/^#/, ""));
      const description = params.get("error_description");
      if (description) {
        dispatch({
          type: "HASH_ERROR",
          message: description.replace(/\+/g, " "),
        });
        window.history.replaceState(
          {},
          "",
          window.location.pathname + window.location.search,
        );
      }
    }

    let cancelled = false;

    const onStorage = (event: StorageEvent) => {
      if (event.key === JOURNAL_KEY || event.key === null) {
        dispatch({ type: "JOURNAL_CHANGED", journalId: deviceJournal() });
      }
    };
    window.addEventListener("storage", onStorage);
    let initialized = false;
    const receive = (session: Session | null) => {
      if (cancelled) return;
      const selected = deviceJournal();
      if (
        session &&
        (wasSignedOut() || (selected && selected !== session.user.id))
      ) {
        // An offline sign-out may leave a stale SDK session behind.
        if (!initialized)
          dispatch({ type: "SESSION_CHANGED", session: null });
        return;
      }
      if (session && !selected) selectJournal(session.user.id);
      dispatch({ type: "SESSION_CHANGED", session });
    };
    const start = async () => {
      try {
        const response = await supabase?.auth.getSession();
        if (!initialized) receive(response?.data.session ?? null);
      } catch (error) {
        reportError("auth.restore", error);
        if (!initialized) receive(null);
      } finally {
        initialized = true;
      }
    };
    void start();
    const subscription = supabase?.auth.onAuthStateChange((event, session) => {
      if (cancelled) return;
      if (event === "PASSWORD_RECOVERY" && session) {
        selectJournal(session.user.id);
        dispatch({ type: "PASSWORD_RECOVERY" });
      }
      receive(session);
      initialized = true;
    }).data.subscription;
    return () => {
      cancelled = true;
      subscription?.unsubscribe();
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  // Sign in effect
  useEffect(() => {
    if (state.phase !== "signingIn" || !state.signInInput) return;

    let cancelled = false;
    const { email, password } = state.signInInput;

    const run = async () => {
      try {
        const { data, error } = await requireCloud().auth.signInWithPassword({
          email,
          password,
        });
        if (cancelled) return;
        if (error) {
          dispatch({
            type: "AUTH_ERROR",
            message: formatAuthError(error),
          });
        } else {
          if (data.session) selectJournal(data.session.user.id);
          dispatch({
            type: "SESSION_CHANGED",
            session: data.session ?? null,
          });
        }
      } catch (error) {
        if (cancelled) return;
        dispatch({
          type: "AUTH_ERROR",
          message:
            error instanceof Error ? error.message : "Unable to sign in.",
        });
      }
    };

    void run();

    return () => {
      cancelled = true;
    };
  }, [state.phase, state.signInInput]);

  // Sign up effect
  useEffect(() => {
    if (state.phase !== "signingUp" || !state.signUpInput) return;

    let cancelled = false;
    const { email, password } = state.signUpInput;

    const run = async () => {
      try {
        const { data, error } = await requireCloud().auth.signUp({
          email,
          password,
        });
        if (cancelled) return;
        if (error) {
          dispatch({
            type: "AUTH_ERROR",
            message: formatAuthError(error),
          });
          return;
        }
        if (data.session) selectJournal(data.session.user.id);
        dispatch({
          type: "SESSION_CHANGED",
          session: data.session ?? null,
        });
      } catch (error) {
        if (cancelled) return;
        dispatch({
          type: "AUTH_ERROR",
          message:
            error instanceof Error ? error.message : "Unable to sign up.",
        });
      }
    };

    void run();

    return () => {
      cancelled = true;
    };
  }, [state.phase, state.signUpInput]);

  // Sign out effect
  useEffect(() => {
    if (state.phase !== "signingOut") return;

    let cancelled = false;

    const run = async () => {
      try {
        if (!supabase) return;
        const { error } = await supabase.auth.signOut({
          scope: "local",
        });
        if (error) reportError("auth.signOut", error);
      } catch (error) {
        reportError("auth.signOut", error);
      } finally {
        if (!cancelled) {
          dispatch({ type: "SESSION_CHANGED", session: null });
        }
      }
    };

    void run();

    return () => {
      cancelled = true;
    };
  }, [state.phase]);

  const signUp = useCallback((email: string, password: string) => {
    dispatch({ type: "SIGN_UP", email, password });
  }, []);

  const signIn = useCallback((email: string, password: string) => {
    dispatch({ type: "SIGN_IN", email, password });
  }, []);

  const signOut = useCallback(async () => {
    selectJournal(null);
    dispatch({ type: "SIGN_OUT" });
  }, []);

  const resetPassword = useCallback(async (email: string) => {
    try {
      const { error } = await requireCloud().auth.resetPasswordForEmail(email);
      if (error) {
        dispatch({ type: "AUTH_ERROR", message: formatAuthError(error) });
        return { success: false };
      }
      return { success: true };
    } catch (error) {
      dispatch({
        type: "AUTH_ERROR",
        message:
          error instanceof Error
            ? error.message
            : "Unable to send reset email.",
      });
      return { success: false };
    }
  }, []);

  const updatePassword = useCallback(async (password: string) => {
    try {
      const { error } = await requireCloud().auth.updateUser({ password });
      if (error) {
        dispatch({ type: "AUTH_ERROR", message: formatAuthError(error) });
        return { success: false };
      }
      dispatch({ type: "CLEAR_PASSWORD_RECOVERY" });
      return { success: true };
    } catch (error) {
      dispatch({
        type: "AUTH_ERROR",
        message:
          error instanceof Error ? error.message : "Unable to update password.",
      });
      return { success: false };
    }
  }, []);

  const clearPasswordRecovery = useCallback(() => {
    dispatch({ type: "CLEAR_PASSWORD_RECOVERY" });
  }, []);

  const clearHashError = useCallback(() => {
    dispatch({ type: "CLEAR_HASH_ERROR" });
  }, []);

  const clearError = useCallback(() => {
    dispatch({ type: "CLEAR_ERROR" });
  }, []);

  return {
    session: state.session,
    journalId: state.journalId,
    user: state.session?.user ?? null,
    authState: state.authState,
    error: state.error,
    hashError: state.hashError,
    isBusy: state.isBusy,
    isPasswordRecovery: state.isPasswordRecovery,
    signUp,
    signIn,
    signOut,
    resetPassword,
    updatePassword,
    clearPasswordRecovery,
    clearHashError,
    clearError,
  };
}
