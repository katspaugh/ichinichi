// @vitest-environment jsdom
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import App from "../App";
import { ServiceProvider } from "../contexts/ServiceProvider";
import * as cloud from "../services/supabase";
import { supabase } from "../services/supabase";

// Mock Supabase client
vi.mock("../services/supabase", () => ({
  supabase: {
    auth: {
      getSession: vi.fn(async () => ({
        data: { session: null },
        error: null,
      })),
      getUser: vi.fn(async () => ({
        data: { user: null },
        error: null,
      })),
      onAuthStateChange: vi.fn(() => ({
        data: {
          subscription: {
            unsubscribe: vi.fn(),
          },
        },
      })),
      signInWithPassword: vi.fn(),
      signUp: vi.fn(),
      signOut: vi.fn(),
    },
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          single: vi.fn(async () => ({ data: null, error: null })),
          order: vi.fn(() => ({
            limit: vi.fn(async () => ({ data: [], error: null })),
          })),
        })),
        order: vi.fn(() => ({
          limit: vi.fn(async () => ({ data: [], error: null })),
        })),
      })),
      insert: vi.fn(async () => ({ data: null, error: null })),
      upsert: vi.fn(async () => ({ data: null, error: null })),
      update: vi.fn(() => ({
        eq: vi.fn(async () => ({ data: null, error: null })),
      })),
      delete: vi.fn(() => ({
        eq: vi.fn(async () => ({ data: null, error: null })),
      })),
    })),
    storage: {
      from: vi.fn(() => ({
        upload: vi.fn(async () => ({ data: null, error: null })),
        download: vi.fn(async () => ({ data: null, error: null })),
        remove: vi.fn(async () => ({ data: null, error: null })),
        list: vi.fn(async () => ({ data: [], error: null })),
      })),
    },
  },
}));

// Mock connectivity
vi.mock("../hooks/useConnectivity", () => ({
  useConnectivity: vi.fn(() => true),
}));

// Mock connectivity service
vi.mock("../services/connectivity", () => ({
  connectivity: {
    getOnline: vi.fn(() => true),
    subscribe: vi.fn(() => () => {}),
  },
}));

// Mock PWA hook
vi.mock("../hooks/usePWA", () => ({
  usePWA: () => ({
    needRefresh: false,
    updateServiceWorker: vi.fn(),
    dismissUpdate: vi.fn(),
  }),
}));

// Mock window.matchMedia
Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: vi.fn().mockImplementation((query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

// Keep weather lookups off the network. A real reply can arrive after the test
// environment is gone and fail the whole run.
vi.stubGlobal("fetch", async () => {
  throw new Error("offline");
});

// Mock scrollIntoView
Element.prototype.scrollIntoView = vi.fn();

// Set __COMMIT_HASH__ global
(globalThis as unknown as { __COMMIT_HASH__: string }).__COMMIT_HASH__ =
  "test-hash";

describe("App initial render", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  it("renders without crashing", async () => {
    const { container } = render(
      <ServiceProvider supabaseClient={supabase}>
        <App />
      </ServiceProvider>,
    );

    await waitFor(() => expect(supabase!.auth.getSession).toHaveBeenCalled());

    // App should render something
    expect(container.firstChild).not.toBeNull();
  });

  it("renders the current year", async () => {
    render(
      <ServiceProvider supabaseClient={supabase}>
        <App />
      </ServiceProvider>,
    );

    const currentYear = new Date().getFullYear().toString();

    await waitFor(
      () => {
        expect(screen.getByText(currentYear)).toBeTruthy();
      },
      { timeout: 3000 },
    );
  });

  it("renders month names in the calendar", async () => {
    render(
      <ServiceProvider supabaseClient={supabase}>
        <App />
      </ServiceProvider>,
    );

    await waitFor(
      () => {
        // At least one month should be visible
        const months = [
          "January",
          "February",
          "March",
          "April",
          "May",
          "June",
          "July",
          "August",
          "September",
          "October",
          "November",
          "December",
        ];
        const foundMonth = months.some((month) => {
          try {
            return screen.getByText(month) !== null;
          } catch {
            return false;
          }
        });
        expect(foundMonth).toBe(true);
      },
      { timeout: 3000 },
    );
  });

  it("clicking on today's cell opens an editable editor", async () => {
    render(
      <ServiceProvider supabaseClient={supabase}>
        <App />
      </ServiceProvider>,
    );

    // First, dismiss the intro modal by clicking "Maybe later"
    await waitFor(
      () => {
        expect(screen.getByText("Maybe later")).toBeTruthy();
      },
      { timeout: 3000 },
    );
    fireEvent.click(screen.getByText("Maybe later"));

    // Wait for vault to be unlocked (needed to click on day cells)
    await waitFor(
      () => {
        const root = document.documentElement;
        expect(root.dataset.vaultUnlocked).toBe("true");
      },
      { timeout: 5000 },
    );

    // Get today's date
    const today = new Date();
    const todayDay = today.getDate();

    // Wait for the calendar to render and find today's cell
    // Today's cell has role="button" and contains the day number
    await waitFor(
      () => {
        // Find all buttons in the calendar (clickable day cells)
        const buttons = screen.getAllByRole("button");
        // Find the one that contains today's day number
        const todayButton = buttons.find((btn) => {
          const text = btn.textContent;
          return text === String(todayDay);
        });
        expect(todayButton).toBeTruthy();
      },
      { timeout: 3000 },
    );

    // Find and click today's cell
    const buttons = screen.getAllByRole("button");
    const todayButton = buttons.find(
      (btn) => btn.textContent === String(todayDay),
    );
    expect(todayButton).toBeTruthy();

    fireEvent.click(todayButton!);

    // Wait for the editor to appear and become editable
    await waitFor(
      () => {
        const textboxes = screen.getAllByRole("textbox");
        const editor = textboxes.find(
          (el) => el.getAttribute("contenteditable") === "true",
        );
        expect(editor).toBeTruthy();
      },
      { timeout: 5000 },
    );

    // Verify the editor is editable
    const textboxes = screen.getAllByRole("textbox");
    const editor = textboxes.find(
      (el) => el.getAttribute("contenteditable") === "true",
    )!;
    expect(editor.getAttribute("contenteditable")).toBe("true");
  }, 15_000); // The waits above can take 13 s in total on a busy machine
});

it.each(["stalled", "removed"])(
  "opens the journal with Supabase %s and hides it only on sign-out",
  async (scenario) => {
    const { createAppDatabase } = await import("../storage/rxdb/database");
    const { selectJournal, deviceJournal } =
      await import("../storage/deviceJournal");
    const id =
      scenario === "stalled"
        ? "bbd17da6-3ec1-4f69-8716-238f26211f01"
        : "bbd17da6-3ec1-4f69-8716-238f26211f02";
    const db = await createAppDatabase(id);
    const date = "01-01-2024";
    await db.notes.insert({
      date,
      content: "Remembered journal entry",
      updatedAt: new Date().toISOString(),
      isDeleted: false,
    });
    selectJournal(id);
    window.history.replaceState({}, "", "?date=" + date);
    if (scenario === "stalled") {
      vi.mocked(supabase!.auth.getSession).mockImplementationOnce(
        () => new Promise(() => {}),
      );
      vi.mocked(supabase!.auth.signOut).mockResolvedValueOnce({ error: null });
    } else {
      vi.spyOn(cloud, "supabase", "get").mockReturnValue(null);
    }
    const app = render(
      <ServiceProvider supabaseClient={supabase}>
        <App />
      </ServiceProvider>,
    );
    try {
      await waitFor(() =>
        expect(document.body.textContent).toContain("Remembered journal entry"),
      );
      fireEvent.click(screen.getByLabelText("Open settings"));
      fireEvent.click(await screen.findByText("Sign out"));
      await waitFor(() =>
        expect(document.body.textContent).not.toContain(
          "Remembered journal entry",
        ),
      );
      expect(deviceJournal()).toBeNull();
      expect((await db.notes.findOne(date).exec())?.content).toBe(
        "Remembered journal entry",
      );
    } finally {
      app.unmount();
      vi.restoreAllMocks();
      await db.close();
      window.history.replaceState({}, "", "/");
    }
  },
);
