// @vitest-environment jsdom
import type { Mock } from "vitest";
import {
  act,
  renderHook,
  render,
  screen,
  waitFor,
  fireEvent,
} from "@testing-library/react";
import type { Session } from "@supabase/supabase-js";
import { useAuth } from "../hooks/useAuth";
import { AuthState } from "../types";
import { supabase } from "../services/supabase";

vi.mock("../services/supabase", () => ({
  supabase: {
    auth: {
      getSession: vi.fn(),
      getUser: vi.fn(async () => ({ data: { user: null }, error: null })),
      onAuthStateChange: vi.fn(() => ({
        data: {
          subscription: {
            unsubscribe: vi.fn(),
          },
        },
      })),
      signInWithPassword: vi.fn(),
      signOut: vi.fn(),
    },
  },
}));

vi.mock("../hooks/useConnectivity", () => ({
  useConnectivity: vi.fn(() => true),
}));

vi.mock("../services/connectivity", () => ({
  connectivity: {
    getOnline: vi.fn(() => true),
    subscribe: vi.fn(() => () => {}),
  },
}));

function createSession(overrides?: Partial<Session>): Session {
  return {
    access_token: "token",
    token_type: "bearer",
    expires_in: 3600,
    refresh_token: "refresh",
    user: {
      id: "12345678-1234-1234-1234-123456789abc",
      aud: "authenticated",
      role: "authenticated",
      email: "test@example.com",
      app_metadata: {},
      user_metadata: {},
      created_at: new Date().toISOString(),
    },
    ...overrides,
  } as Session;
}

function AuthHarness() {
  const auth = useAuth();
  return (
    <div>
      <div data-testid="auth-state">{auth.authState}</div>
      <button onClick={() => void auth.signIn("a@b.com", "password")}>
        Sign in
      </button>
      <button onClick={() => void auth.signOut()}>Sign out</button>
    </div>
  );
}

describe("useAuth", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("updates auth state to signed in after sign in when auth events are silent", async () => {
    (supabase!.auth.getSession as Mock).mockResolvedValueOnce({
      data: { session: null },
      error: null,
    });
    (supabase!.auth.signInWithPassword as Mock).mockResolvedValueOnce({
      data: { session: createSession() },
      error: null,
    });

    render(<AuthHarness />);

    await waitFor(() => {
      expect(supabase!.auth.getSession).toHaveBeenCalled();
    });

    await waitFor(() => {
      expect(screen.getByTestId("auth-state").textContent).toBe(
        AuthState.SignedOut,
      );
    });

    fireEvent.click(screen.getByText("Sign in"));

    await waitFor(() => {
      expect(screen.getByTestId("auth-state").textContent).toBe(
        AuthState.SignedIn,
      );
    });
  });

  it("updates auth state to signed out after sign out when auth events are silent", async () => {
    (supabase!.auth.getSession as Mock).mockResolvedValueOnce({
      data: { session: createSession() },
      error: null,
    });
    (supabase!.auth.signOut as Mock).mockResolvedValueOnce({
      error: null,
    });

    render(<AuthHarness />);

    await waitFor(() => {
      expect(supabase!.auth.getSession).toHaveBeenCalled();
    });

    await waitFor(() => {
      expect(screen.getByTestId("auth-state").textContent).toBe(
        AuthState.SignedIn,
      );
    });

    fireEvent.click(screen.getByText("Sign out"));

    await waitFor(() => {
      expect(screen.getByTestId("auth-state").textContent).toBe(
        AuthState.SignedOut,
      );
    });
  });
});

describe("device journal", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  it("keeps the journal after session loss and reload, but forgets it on explicit sign-out", async () => {
    const client = supabase!.auth;
    const session = createSession();
    vi.mocked(client.getSession).mockResolvedValueOnce({
      data: { session },
      error: null,
    });
    const { result, unmount } = renderHook(useAuth);
    await waitFor(() => expect(result.current.journalId).toBe(session.user.id));
    const notify = vi.mocked(client.onAuthStateChange).mock.calls[0][0];
    act(() => {
      notify("SIGNED_OUT", null);
    });
    expect(result.current.user).toBeNull();
    expect(result.current.journalId).toBe(session.user.id);
    unmount();

    vi.mocked(client.getSession).mockRejectedValueOnce(
      new Error("unavailable"),
    );
    const offline = renderHook(useAuth);
    await waitFor(() =>
      expect(offline.result.current.authState).toBe(AuthState.SignedOut),
    );
    expect(offline.result.current.journalId).toBe(session.user.id);
    vi.mocked(client.signOut).mockRejectedValueOnce(new Error("offline"));
    await act(async () => {
      await offline.result.current.signOut();
    });
    expect(offline.result.current.journalId).toBeNull();
    offline.unmount();

    vi.mocked(client.getSession).mockResolvedValueOnce({
      data: { session },
      error: null,
    });
    const after = renderHook(useAuth);
    await waitFor(() =>
      expect(after.result.current.authState).toBe(AuthState.SignedOut),
    );
    expect(after.result.current.journalId).toBeNull();
    expect(after.result.current.user).toBeNull();

    const onAuthChange = vi.mocked(client.onAuthStateChange).mock.calls.at(-1)![0];
    (client.signInWithPassword as Mock).mockImplementationOnce(async () => {
      await onAuthChange("SIGNED_IN", session);
      return { data: { session }, error: null };
    });
    act(() => after.result.current.signIn("test@example.com", "password"));
    await waitFor(() =>
      expect(after.result.current.user?.id).toBe(session.user.id),
    );
    expect(after.result.current.journalId).toBe(session.user.id);
  });
});
