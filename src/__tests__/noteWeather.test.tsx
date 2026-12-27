// @vitest-environment jsdom
import { act, render, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { NoteLogView } from "../components/NoteLog/NoteLogView";
import { ServiceContext, type ServiceContextValue } from "../contexts/serviceContext";
import { useNoteRepository } from "../hooks/useNoteRepository";
import { AppMode } from "../hooks/useAppMode";
import { createAppDatabase, type AppDatabase } from "../storage/rxdb/database";
import { formatDate, getTodayString } from "../utils/date";

const setWeather = vi.hoisted(() => vi.fn());
const live = vi.hoisted(() => ({
  icon: "🌧️",
  temperatureHigh: 9,
  temperatureLow: 3,
  unit: "C" as const,
  city: "Berlin",
  timestamp: 1,
}));
const sunny = { icon: "☀️", temperatureHigh: 30, temperatureLow: 20, unit: "C" as const, city: "Rome" };

vi.mock("../contexts/weatherContext", () => ({
  useWeatherContext: () => ({
    state: { showWeather: true, dailyWeather: live },
    formatWeatherLabel: () => null,
  }),
}));
vi.mock("../contexts/noteRepositoryContext", () => ({
  useNoteRepositoryContext: () => ({
    imageRepository: null,
    weather: null,
    setWeather,
    setDraft: vi.fn(),
    noteSections: new Map(),
  }),
}));
vi.mock("../contexts/routingContext", () => ({
  useRoutingContext: () => ({ navigateToDate: vi.fn() }),
}));

function yesterday() {
  const date = new Date();
  date.setDate(date.getDate() - 1);
  return formatDate(date);
}

const services = { supabase: null } as unknown as ServiceContextValue;
const wrapper = ({ children }: { children: ReactNode }) => (
  <ServiceContext.Provider value={services}>{children}</ServiceContext.Provider>
);
const noKeys = new Map<string, CryptoKey>();

describe("note weather", () => {
  let db: AppDatabase;
  let journalId: string;

  beforeEach(async () => {
    setWeather.mockReset();
    journalId = `weather-${Math.random().toString(36).slice(2)}`;
    db = await createAppDatabase(journalId);
  });
  afterEach(async () => {
    await db.close();
  });

  const stored = async (date: string) =>
    (await db.notes.findOne(date).exec())?.toJSON();

  async function openNote(date: string) {
    const view = renderHook(
      (props: { date: string }) =>
        useNoteRepository({
          mode: AppMode.Local,
          journalId,
          vaultKey: null,
          keyring: noKeys,
          activeKeyId: null,
          date: props.date,
          year: new Date().getFullYear(),
        }),
      { wrapper, initialProps: { date } },
    );
    await waitFor(() => {
      expect(view.result.current.repository).not.toBeNull();
      expect(view.result.current.isContentReady).toBe(true);
    });
    return view;
  }

  it("keeps yesterday's weather when yesterday's text is edited", async () => {
    const date = yesterday();
    await db.notes.insert({ date, content: "old", updatedAt: "2024-01-01T00:00:00.000Z", isDeleted: false, weather: sunny });
    const { result, unmount } = await openNote(date);

    act(() => result.current.setContent("edited", result.current.content));
    await waitFor(async () => expect((await stored(date))?.content).toBe("edited"), { timeout: 3000 });

    expect((await stored(date))?.weather).toEqual(sunny);
    unmount();
  });

  it("keeps weather when leaving the day flushes a pending edit", async () => {
    const date = yesterday();
    await db.notes.insert({ date, content: "old", updatedAt: "2024-01-01T00:00:00.000Z", isDeleted: false, weather: sunny });
    const { result, rerender, unmount } = await openNote(date);

    act(() => result.current.setContent("edited", result.current.content));
    rerender({ date: getTodayString() });
    await waitFor(async () => expect((await stored(date))?.content).toBe("edited"));

    expect((await stored(date))?.weather).toEqual(sunny);
    unmount();
  });

  it("stores today's weather with the first entry, and only for today", async () => {
    const today = getTodayString();
    const { result, rerender, unmount } = await openNote(today);

    act(() => result.current.setWeather(sunny));
    act(() => result.current.setContent("first entry", result.current.content));
    await waitFor(async () => expect((await stored(today))?.weather).toEqual(sunny), { timeout: 3000 });

    const date = yesterday();
    rerender({ date });
    act(() => result.current.setContent("backfilled", result.current.content));
    await waitFor(async () => expect((await stored(date))?.content).toBe("backfilled"), { timeout: 3000 });
    expect((await stored(date))?.weather ?? null).toBeNull();
    unmount();
  });

  it("today's view saves live weather to the note, past days do not", () => {
    const props = { content: "", onChange: vi.fn(), isContentReady: true };
    const past = render(<NoteLogView date="01-01-2024" readOnly {...props} />);
    expect(setWeather).not.toHaveBeenCalled();
    past.unmount();

    render(<NoteLogView date={getTodayString()} {...props} />);
    const { timestamp: _timestamp, ...saved } = live;
    expect(setWeather).toHaveBeenCalledWith(saved);
  });
});
