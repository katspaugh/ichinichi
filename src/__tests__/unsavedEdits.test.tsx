// @vitest-environment jsdom
import { act, fireEvent, render, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { NoteLogView } from "../components/NoteLog/NoteLogView";
import { NoteRepositoryContext } from "../contexts/noteRepositoryContext";
import { ServiceContext, type ServiceContextValue } from "../contexts/serviceContext";
import { AppMode } from "../hooks/useAppMode";
import { useNoteRepository } from "../hooks/useNoteRepository";
import { createE2eeService } from "../services/e2eeService";
import type { ImageRepository } from "../storage/imageRepository";
import { createAppDatabase, type AppDatabase } from "../storage/rxdb/database";
import { RxDBNoteRepository } from "../storage/rxdb/noteRepository";
import { createUnsavedEdits, restoreUnsavedEdits, type UnsavedEdit } from "../storage/unsavedEdits";
import { mergeNotes } from "../utils/mergeNotes";
import { fakeSupabase, noteRow } from "./helpers/fakeSupabase";

const imageRepository = {
  upload: vi.fn(() => new Promise<never>(() => {})),
  get: vi.fn(async () => ({ ok: true, value: null })),
  getUrl: vi.fn(async () => ({ ok: true, value: null })),
  getByNoteDate: vi.fn(async () => ({ ok: true, value: [] })),
} as unknown as ImageRepository;
vi.mock("../contexts/weatherContext", () => ({
  useWeatherContext: () => ({
    state: { showWeather: false, dailyWeather: null },
    formatWeatherLabel: () => null,
  }),
}));
vi.mock("../contexts/routingContext", () => ({
  useRoutingContext: () => ({ navigateToDate: vi.fn() }),
}));
vi.mock("../utils/imageCompression", () => ({ compressImage: async (blob: File) => ({ blob }) }));

const day = "01-01-2024";
const entry = (hour: string, text: string) =>
  `<hr data-timestamp="2024-01-01T${hour}:00:00.000Z" contenteditable="false">${text}`;
const entries = () => Object.keys(localStorage).filter((key) => key.includes("unsaved_edit"));
const readEdits = async (journal: string) => {
  const edits: UnsavedEdit[] = [];
  await restoreUnsavedEdits(journal, async (edit) => edits.push(edit) < 0);
  return edits;
};

beforeEach(() => localStorage.clear());

describe("unsaved edits", () => {
  it("are gone once stored", () => {
    const edits = createUnsavedEdits("j");
    edits.keep({ date: day, content: "a", base: "" });
    expect(entries()).toHaveLength(1);
    edits.stored({ date: day, content: "a", base: "" });
    expect(entries()).toEqual([]);
  });

  it("keep the text of an earlier edit that never reached the database", async () => {
    const edits = createUnsavedEdits("j");
    const first = entry("08", "one");
    const both = first + entry("09", "two");
    // The second edit starts from the first, which is still being saved
    edits.keep({ date: day, content: first, base: "" });
    edits.keep({ date: day, content: both, base: first });

    const [{ content, base }] = await readEdits("j");
    expect(mergeNotes(base, content, "")).toBe(both);
    // Had the first edit been stored, it would be the base
    edits.stored({ date: day, content: first, base: "" });
    expect(await readEdits("j")).toEqual([{ date: day, content: both, base: first }]);
  });

  it("belong to one journal and stay if they cannot be stored", async () => {
    createUnsavedEdits("mine").keep({ date: day, content: "a", base: "" });
    expect(await readEdits("other")).toEqual([]);
    expect(await readEdits("mine")).toHaveLength(1);
    expect(entries()).toHaveLength(1);
  });

  it("do not stop the journal from opening if the browser blocks localStorage", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("localStorage", new Proxy({}, {
      ownKeys: () => { throw new Error("denied"); },
    }));
    await expect(restoreUnsavedEdits("j", async () => true)).resolves.toBeUndefined();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("are not removed if their tab writes newer text during the restore", async () => {
    const otherTab = createUnsavedEdits("j");
    otherTab.keep({ date: day, content: "older", base: "" });
    await restoreUnsavedEdits("j", async () => {
      otherTab.keep({ date: day, content: "newer", base: "" });
      return true;
    });
    expect(await readEdits("j")).toEqual([{ date: day, content: "newer", base: "" }]);
  });

  it("are stored even if another one is damaged", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const edits = createUnsavedEdits("j");
    edits.keep({ date: day, content: "damaged", base: "" });
    localStorage.setItem(entries()[0], "{");
    edits.keep({ date: "02-01-2024", content: "a", base: "" });
    expect(await readEdits("j")).toEqual([{ date: "02-01-2024", content: "a", base: "" }]);
    vi.restoreAllMocks();
  });
});

describe("closing the page", () => {
  const services = { supabase: null } as unknown as ServiceContextValue;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ServiceContext.Provider value={services}>{children}</ServiceContext.Provider>
  );
  const noKeys = new Map<string, CryptoKey>();
  let db: AppDatabase;
  let journalId: string;
  const useJournal = () =>
    useNoteRepository({
      mode: AppMode.Local, journalId, vaultKey: null, keyring: noKeys, activeKeyId: null, date: day, year: 2024,
    });
  const Day = () => {
    const notes = useJournal();
    return (
      <NoteRepositoryContext.Provider value={{ ...notes, imageRepository }}>
        <NoteLogView
          date={day}
          content={notes.content}
          onChange={notes.setContent}
          isContentReady={notes.isContentReady}
        />
      </NoteRepositoryContext.Provider>
    );
  };
  beforeEach(async () => {
    journalId = `closing-${Math.random().toString(36).slice(2)}`;
    db = await createAppDatabase(journalId);
    await new RxDBNoteRepository(db).save(day, entry("08", "one"));
    URL.createObjectURL = () => "blob:photo";
    URL.revokeObjectURL = () => {};
  });
  afterEach(async () => {
    await db.close();
  });
  async function openDay() {
    const view = render(<Day />, { wrapper });
    await waitFor(() => expect(view.container.textContent).toContain("one"));
    return view;
  }
  const unsavedText = async () => (await readEdits(db.name)).map(({ content }) => content);

  it("keeps the composer text and an entry being edited", async () => {
    const view = await openDay();
    const one = view.getAllByRole("textbox").find((el) => el.textContent === "one")!;
    fireEvent.click(one);
    one.textContent = "one, edited";
    view.getByLabelText("New entry").textContent = "my draft";
    act(() => void window.dispatchEvent(new Event("pagehide")));

    const [text] = await unsavedText();
    expect(text).toContain(entry("08", "one, edited"));
    expect(text).toMatch(/>my draft$/);
    await waitFor(() => expect(entries()).toEqual([]), { timeout: 3000 });
    expect((await db.notes.findOne(day).exec())?.content).toBe(text);
    view.unmount();
  });

  async function openWithUpload() {
    const view = await openDay();
    view.getByLabelText("New entry").textContent = "my draft";
    const input = view.container.querySelector<HTMLInputElement>("input[type=file]")!;
    await act(async () => {
      fireEvent.change(input, { target: { files: [new File(["x"], "photo.jpg", { type: "image/jpeg" })] } });
    });
    return view;
  }
  function setVisibility(state: DocumentVisibilityState) {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
  }

  it("keeps the text of a hidden page that waits for a photo", async () => {
    const view = await openWithUpload();
    setVisibility("hidden");
    // The browser may end the page now, without another event
    expect((await unsavedText())[0]).toMatch(/>my draft$/);

    setVisibility("visible");
    expect(entries()).toEqual([]);
    expect(view.getByLabelText("New entry").textContent).toBe("my draft");
    expect(view.container.querySelector("img")).not.toBeNull();
    view.unmount();
    vi.restoreAllMocks();
  });

  it("keeps the text while the camera or the file picker covers the page", async () => {
    const view = await openDay();
    view.getByLabelText("New entry").textContent = "my draft";
    fireEvent.click(view.getByRole("button", { name: /photo|image/i }));
    setVisibility("hidden");
    expect((await unsavedText())[0]).toMatch(/>my draft$/);
    expect(view.getByLabelText("New entry").textContent).toBe("my draft");
    setVisibility("visible");
    expect(entries()).toEqual([]);
    view.unmount();
    vi.restoreAllMocks();
  });

  it("keeps the composer text while a photo is uploading", async () => {
    const view = await openWithUpload();
    act(() => void window.dispatchEvent(new Event("pagehide")));
    expect((await unsavedText())[0]).toMatch(/>my draft$/);
    view.unmount();
  });

  it("uploads the text of a signed-in user, next to a change from another device", async () => {
    const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
    const e2ee = createE2eeService({ activeKeyId: "known", getKey: () => key });
    const sealed = await e2ee.encryptNoteContent({ content: entry("08", "one") + entry("10", "other device") });
    if (!sealed) throw new Error("could not prepare the server note");
    const rows = [{ ...noteRow(1), ciphertext: sealed.ciphertext, nonce: sealed.nonce }];
    createUnsavedEdits(db.name).keep({
      date: day, content: entry("08", "one") + entry("09", "mine"), base: entry("08", "one"),
    });

    const cloud = {
      supabase: fakeSupabase(rows), e2eeFactory: { create: createE2eeService },
    } as unknown as ServiceContextValue;
    const keyring = new Map([["known", key]]);
    const view = renderHook(
      () =>
        useNoteRepository({
          mode: AppMode.Cloud, journalId, vaultKey: key, keyring, activeKeyId: "known", date: day, year: 2024,
        }),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <ServiceContext.Provider value={cloud}>{children}</ServiceContext.Provider>
        ),
      },
    );
    const all = entry("08", "one") + entry("09", "mine") + entry("10", "other device");
    await waitFor(() => expect(view.result.current.content).toBe(all), { timeout: 3000 });
    await waitFor(async () => {
      const [row] = rows;
      const onServer = await e2ee.decryptNoteRecord({
        keyId: row.key_id, ciphertext: row.ciphertext, nonce: row.nonce,
      });
      expect(onServer?.content).toBe(all);
    }, { timeout: 3000 });
    expect(entries()).toEqual([]);
    view.unmount();
  });

  it("stores the text at the next start, next to newer changes", async () => {
    createUnsavedEdits(db.name).keep({
      date: day, content: entry("08", "one") + entry("09", "mine"), base: entry("08", "one"),
    });
    await db.notes.findOne(day).incrementalPatch({ content: entry("08", "one") + entry("10", "other tab") });

    const view = renderHook(useJournal, { wrapper });
    await waitFor(() => expect(view.result.current.isContentReady).toBe(true));
    expect(view.result.current.content).toBe(entry("08", "one") + entry("09", "mine") + entry("10", "other tab"));
    expect(entries()).toEqual([]);
    view.unmount();
  });
});
