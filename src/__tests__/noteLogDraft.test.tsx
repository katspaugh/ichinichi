// @vitest-environment jsdom
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { NoteLogView } from "../components/NoteLog/NoteLogView";
import { ServiceContext, type ServiceContextValue } from "../contexts/serviceContext";
import { AppMode } from "../hooks/useAppMode";
import { useNoteRepository } from "../hooks/useNoteRepository";
import { createAppDatabase, type AppDatabase } from "../storage/rxdb/database";
import { RxDBNoteRepository } from "../storage/rxdb/noteRepository";
import { getTodayString } from "../utils/date";

const imageRepository = vi.hoisted(() => ({
  upload: vi.fn(() => new Promise(() => {})),
  get: vi.fn(async () => ({ ok: true, value: null })),
  getUrl: vi.fn(async () => ({ ok: true, value: null })),
  getByNoteDate: vi.fn(async () => ({ ok: true, value: [] })),
}));

vi.mock("../contexts/weatherContext", () => ({
  useWeatherContext: () => ({
    state: { showWeather: false, dailyWeather: null },
    formatWeatherLabel: () => null,
  }),
}));
vi.mock("../contexts/noteRepositoryContext", () => ({
  useNoteRepositoryContext: () => ({
    imageRepository, weather: null, setWeather: vi.fn(), setDraft: vi.fn(), noteSections: new Map(),
  }),
}));
vi.mock("../contexts/routingContext", () => ({
  useRoutingContext: () => ({ navigateToDate: vi.fn() }),
}));
vi.mock("../utils/imageCompression", () => ({ compressImage: async (blob: File) => ({ blob }) }));

const today = getTodayString();
const otherDay = "01-01-2020";
const services = { supabase: null } as unknown as ServiceContextValue;
const wrapper = ({ children }: { children: ReactNode }) => (
  <ServiceContext.Provider value={services}>{children}</ServiceContext.Provider>
);
const noKeys = new Map<string, CryptoKey>();

describe("an unsaved entry", () => {
  let db: AppDatabase;
  let journalId: string;
  beforeEach(async () => {
    journalId = `draft-${Math.random().toString(36).slice(2)}`;
    db = await createAppDatabase(journalId);
    await new RxDBNoteRepository(db).save(otherDay, "other day");
    URL.createObjectURL = () => "blob:photo";
    URL.revokeObjectURL = () => {};
  });
  afterEach(async () => {
    await db.close();
  });

  /** Like the app: the year view has no date, and past days are read-only. */
  const App = ({ date }: { date: string | null }) => {
    const notes = useNoteRepository({
      mode: AppMode.Local, journalId, vaultKey: null, keyring: noKeys, activeKeyId: null, date, year: 2020,
    });
    return date ? (
      <NoteLogView
        date={date}
        content={notes.content}
        onChange={notes.setContent}
        isContentReady={notes.isContentReady}
        readOnly={date !== today}
      />
    ) : null;
  };
  const stored = async (date: string) => (await db.notes.findOne(date).exec())?.content;

  async function typeDraft() {
    const view = render(<App date={today} />, { wrapper });
    await waitFor(() => expect(view.queryByLabelText("New entry")).not.toBeNull());
    const composer = view.getByLabelText("New entry");
    composer.textContent = "my draft";
    fireEvent.input(composer);
    return { view, composer };
  }

  it.each([
    ["another day", otherDay],
    ["the year view", null],
  ])("is saved when switching to %s", async (_, next) => {
    const { view } = await typeDraft();
    view.rerender(<App date={next} />);

    await waitFor(async () => expect(await stored(today)).toMatch(/^<hr [^>]*>my draft$/));
    expect(await stored(otherDay)).toBe("other day");
    if (next) await waitFor(() => expect(view.container.textContent).toContain("other day"));
    expect(view.container.textContent).not.toContain("my draft");

    view.rerender(<App date={today} />);
    await waitFor(() => expect(view.container.textContent).toContain("my draft"));
    expect(view.getByLabelText("New entry").textContent).toBe("");
    view.unmount();
  });

  it("is saved without a photo that is still uploading", async () => {
    const { view } = await typeDraft();
    const input = view.container.querySelector<HTMLInputElement>("input[type=file]")!;
    await act(async () => {
      fireEvent.change(input, { target: { files: [new File(["x"], "photo.jpg", { type: "image/jpeg" })] } });
    });
    expect(view.container.querySelector("img")).not.toBeNull();
    view.rerender(<App date={otherDay} />);
    await waitFor(async () => expect(await stored(today)).toMatch(/^<hr [^>]*>my draft$/));
    view.unmount();
  });

  it("adds nothing when the composer is empty", async () => {
    const view = render(<App date={today} />, { wrapper });
    await waitFor(() => expect(view.queryByLabelText("New entry")).not.toBeNull());
    view.rerender(<App date={null} />);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await stored(today)).toBeUndefined();
    view.unmount();
  });
});
