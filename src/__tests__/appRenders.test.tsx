// @vitest-environment jsdom
import { Blob as NodeBlob } from "node:buffer";
import * as downloads from "../services/exportNotes";
import {
  act,
  render,
  screen,
  waitFor,
  fireEvent,
} from "@testing-library/react";
import App from "../App";
import { createAppDatabase } from "../storage/rxdb/database";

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
    const { container } = render(<App />);

    expect(screen.queryByText(/sign in/i)).toBeNull();

    // App should render something
    expect(screen.queryByText("A note about sync")).toBeNull();
    expect(container.firstChild).not.toBeNull();
  });

  it("renders the current year", async () => {
    render(<App />);

    const currentYear = new Date().getFullYear().toString();

    await waitFor(
      () => {
        expect(screen.getByText(currentYear)).toBeTruthy();
      },
      { timeout: 3000 },
    );
  });

  it("renders month names in the calendar", async () => {
    render(<App />);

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
    render(<App />);

    // First, dismiss the intro modal by clicking "Open calendar"
    await waitFor(
      () => {
        expect(screen.getByText("Open calendar")).toBeTruthy();
      },
      { timeout: 3000 },
    );
    fireEvent.click(screen.getByText("Open calendar"));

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
  });

  it("notifies former cloud users once even after sign-out", () => {
    window.history.replaceState({}, "", "/");
    localStorage.setItem("dailynote_has_logged_in_v1", "1");
    const app = render(<App />);
    expect(screen.getByText("A note about sync")).toBeTruthy();
    expect(screen.queryByText("Welcome to Ichinichi")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Got it" }));
    app.unmount();
    render(<App />);
    expect(screen.queryByText("A note about sync")).toBeNull();
  });

  it("opens a cached journal without a network or a valid token", async () => {
    const id = "12345678-1234-1234-1234-123456789abc";
    const db = await createAppDatabase(id);
    await db.notes.insert({
      date: "01-01-2024",
      content: "Offline journal entry",
      updatedAt: new Date().toISOString(),
      isDeleted: false,
    });
    localStorage.setItem(
      "sb-qwoliodtvhxxyrhqysnd-auth-token",
      JSON.stringify({ user: { id }, expires_at: 1 }),
    );
    window.history.replaceState({}, "", "?date=01-01-2024");
    render(<App />);
    await waitFor(() =>
      expect(document.body.textContent).toContain("Offline journal entry"),
    );
    expect(
      screen.getByRole("dialog", { name: "A note about sync" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Backup settings" }));
    expect(screen.queryByText("A note about sync")).toBeNull();
    expect(screen.getByRole("button", { name: "Save backup" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Restore backup" })).toBeTruthy();
    expect(screen.queryByText(/sign in/i)).toBeNull();
  });

  it("downloads and restores through Settings with confirmation", async () => {
    vi.stubGlobal("Blob", NodeBlob);
    const download = vi
      .spyOn(downloads, "downloadBlob")
      .mockImplementation(() => {});
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    try {
      const db = await createAppDatabase("local");
      const date = "03-01-2024";
      await db.notes.insert({
        date,
        content: "Round trip",
        updatedAt: new Date().toISOString(),
        isDeleted: false,
      });
      window.history.replaceState({}, "", "?year=2024");
      render(<App />);
      fireEvent.click(screen.getByRole("button", { name: "Open settings" }));
      const save = await screen.findByRole("button", { name: "Save backup" });
      await waitFor(() => expect(save.hasAttribute("disabled")).toBe(false));
      fireEvent.click(save);
      await waitFor(() => expect(download).toHaveBeenCalledOnce());
      const [file, name] = download.mock.calls[0];
      expect(name).toMatch(/\.ichinichi$/);
      await act(async () => {
        await (await db.notes.findOne(date).exec())?.remove();
      });
      const input = screen.getByLabelText("Backup file");
      fireEvent.change(input, { target: { files: [file] } });
      await screen.findByText("Restore cancelled.");
      expect(await db.notes.findOne(date).exec()).toBeNull();
      confirm.mockReturnValue(true);
      fireEvent.change(input, { target: { files: [file] } });
      await screen.findByText(/Added 1 note/);
      expect((await db.notes.findOne(date).exec())?.content).toBe("Round trip");
    } finally {
      download.mockRestore();
      confirm.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
