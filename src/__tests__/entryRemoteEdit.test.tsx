// @vitest-environment jsdom
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { NoteLogView } from "../components/NoteLog/NoteLogView";
import { ServiceContext, type ServiceContextValue } from "../contexts/serviceContext";
import { AppMode } from "../hooks/useAppMode";
import { useNoteRepository } from "../hooks/useNoteRepository";
import { createAppDatabase, type AppDatabase } from "../storage/rxdb/database";
import { RxDBNoteRepository } from "../storage/rxdb/noteRepository";

vi.mock("../contexts/weatherContext", () => ({
  useWeatherContext: () => ({
    state: { showWeather: false, dailyWeather: null },
    formatWeatherLabel: () => null,
  }),
}));
vi.mock("../contexts/noteRepositoryContext", () => ({
  useNoteRepositoryContext: () => ({
    imageRepository: null, weather: null, setWeather: vi.fn(), setDraft: vi.fn(), noteSections: new Map(),
  }),
}));
vi.mock("../contexts/routingContext", () => ({
  useRoutingContext: () => ({ navigateToDate: vi.fn() }),
}));

const day = "01-01-2024";
const entry = (hour: string, text: string) =>
  `<hr data-timestamp="2024-01-01T${hour}:00:00.000Z" contenteditable="false">${text}`;
const services = { supabase: null } as unknown as ServiceContextValue;
const wrapper = ({ children }: { children: ReactNode }) => (
  <ServiceContext.Provider value={services}>{children}</ServiceContext.Provider>
);
const noKeys = new Map<string, CryptoKey>();

describe("editing an entry that another device changes meanwhile", () => {
  let db: AppDatabase;
  let journalId: string;
  beforeEach(async () => {
    journalId = `entry-${Math.random().toString(36).slice(2)}`;
    db = await createAppDatabase(journalId);
    await new RxDBNoteRepository(db).save(day, entry("08", "one") + entry("09", "two"));
  });
  afterEach(async () => {
    await db.close();
  });

  const Day = () => {
    const notes = useNoteRepository({
      mode: AppMode.Local, journalId, vaultKey: null, keyring: noKeys, activeKeyId: null, date: day, year: 2024,
    });
    return (
      <NoteLogView
        date={day}
        content={notes.content}
        onChange={notes.setContent}
        isContentReady={notes.isContentReady}
      />
    );
  };
  async function openDay() {
    const view = render(<Day />, { wrapper });
    // Newest first, below the composer
    const find = (text: string) => view.getAllByRole("textbox").find((el) => el.textContent === text)!;
    await waitFor(() => expect(find("two")).toBeTruthy());
    return { ...view, find };
  }
  const receive = (content: string) =>
    act(async () => {
      await (await db.notes.findOne(day).exec())?.incrementalPatch({ content });
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
  const expectStored = (content: string) =>
    waitFor(async () => expect((await db.notes.findOne(day).exec())?.content).toBe(content), { timeout: 3000 });

  it("keeps both edits of the entry", async () => {
    const view = await openDay();
    const two = view.find("two");
    fireEvent.click(two);
    two.textContent = "two, mine";
    await receive(entry("08", "one") + entry("09", "two, theirs"));
    expect(two.textContent).toBe("two, mine");
    fireEvent.blur(two);
    await expectStored(entry("08", "one") + entry("09", "<div>two, mine</div><div>two, theirs</div>"));
    view.unmount();
  });

  it("keeps their edit when the entry is emptied and deleted here", async () => {
    const view = await openDay();
    const two = view.find("two");
    fireEvent.click(two);
    two.textContent = "";
    await receive(entry("08", "one") + entry("09", "two, theirs"));
    fireEvent.keyDown(two, { key: "Backspace" });
    await waitFor(() => expect(view.find("two, theirs")).toBeTruthy());
    await new Promise((resolve) => setTimeout(resolve, 700));
    await expectStored(entry("08", "one") + entry("09", "two, theirs"));
    view.unmount();
  });

  it("keeps unsaved typing when the entry is deleted there", async () => {
    const view = await openDay();
    const two = view.find("two");
    fireEvent.click(two);
    two.textContent = "two, mine";
    await receive(entry("08", "one"));
    await expectStored(entry("08", "one") + entry("09", "two, mine"));
    await waitFor(() => expect(view.find("two, mine")).toBeTruthy());
    view.unmount();
  });

  it("lets an entry go that was only opened here", async () => {
    const view = await openDay();
    fireEvent.click(view.find("two"));
    await receive(entry("08", "one"));
    await new Promise((resolve) => setTimeout(resolve, 700));
    await expectStored(entry("08", "one"));
    view.unmount();
  });

  it("saves an edit that started without a click", async () => {
    const view = await openDay();
    const two = view.find("two");
    two.textContent = "two, mine";
    fireEvent.input(two);
    fireEvent.blur(two);
    await expectStored(entry("08", "one") + entry("09", "two, mine"));
    view.unmount();
  });

  it("drops an edit cancelled with Escape", async () => {
    const view = await openDay();
    const two = view.find("two");
    two.textContent = "two, mine";
    fireEvent.input(two);
    fireEvent.keyDown(two, { key: "Escape" });
    fireEvent.blur(two);
    view.unmount();
    await new Promise((resolve) => setTimeout(resolve, 700));
    await expectStored(entry("08", "one") + entry("09", "two"));
  });

  it("deletes an emptied entry nobody else changed", async () => {
    const view = await openDay();
    const two = view.find("two");
    fireEvent.click(two);
    two.textContent = "";
    fireEvent.keyDown(two, { key: "Backspace" });
    await expectStored(entry("08", "one"));
    view.unmount();
  });
});
