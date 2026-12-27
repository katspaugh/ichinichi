// @vitest-environment jsdom
import { act, fireEvent, render, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { ServiceContext, type ServiceContextValue } from "../../contexts/serviceContext";
import { AppMode } from "../../hooks/useAppMode";
import { useNoteRepository } from "../../hooks/useNoteRepository";
import { err } from "../../domain/result";
import { noteConflictHandler } from "../../storage/rxdb/conflictHandler";
import { createAppDatabase, type AppDatabase } from "../../storage/rxdb/database";
import { RxDBNoteRepository } from "../../storage/rxdb/noteRepository";
import { startReplication, type ReplicationCrypto } from "../../storage/rxdb/replication";
import { createUnsentNotes } from "../../storage/unsentNotes";
import { EditorHarness } from "../ct/EditorHarness";
import { cryptoWith, fakeSupabase, noteRow, type Row } from "../helpers/fakeSupabase";

const day = "01-01-2024";
const entry = (hour: string, text: string) =>
  `<hr data-timestamp="2024-01-01T${hour}:00:00.000Z" contenteditable="false">${text}`;
const newId = () => Math.random().toString(36).slice(2);

class Device {
  readonly db: AppDatabase;
  readonly id: string;
  readonly rows: Row[];
  readonly repo: RxDBNoteRepository;
  constructor(db: AppDatabase, id: string, rows: Row[]) {
    this.db = db;
    this.id = id;
    this.rows = rows;
    this.repo = new RxDBNoteRepository(db);
  }
  async text() {
    const note = await this.repo.get(day);
    return note.ok ? note.value?.content : undefined;
  }
  write(content: string) {
    return this.repo.save(day, content);
  }
  async goOnline(crypto: ReplicationCrypto = cryptoWith("known")) {
    const handle = startReplication(this.db, fakeSupabase(this.rows), crypto, this.id);
    await handle.notes.awaitInitialReplication();
    await handle.notes.awaitInSync();
    return async () => {
      handle.cancel();
      await handle.notes.cancel();
    };
  }
  /** Goes online, exchanges notes with the server and goes offline again. */
  async sync(crypto?: ReplicationCrypto) {
    const goOffline = await this.goOnline(crypto);
    await goOffline();
  }
}

describe("two devices editing the same day", () => {
  let rows: Row[];
  let phone: Device;
  let laptop: Device;
  const devices: Device[] = [];
  const addDevice = async () => {
    const id = `device-${newId()}`;
    const device = new Device(await createAppDatabase(id, { memory: true }), id, rows);
    devices.push(device);
    return device;
  };
  const onServer = () => atob(rows[0].ciphertext);

  beforeEach(async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    rows = [];
    phone = await addDevice();
    laptop = await addDevice();
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(devices.splice(0).map((device) => device.db.close()));
  });

  async function expectSettledOn(text: string) {
    for (let round = 0; round < 2; round++) {
      await laptop.sync();
      await phone.sync();
    }
    expect(await phone.text()).toBe(text);
    expect(await laptop.text()).toBe(text);
    expect(onServer()).toBe(text);
  }

  it("keeps an entry written offline and one written online", async () => {
    await phone.write(entry("08", "shared"));
    await phone.sync();
    await laptop.sync();

    await phone.write(entry("08", "shared") + entry("09", "phone, offline"));
    await laptop.write(entry("08", "shared") + entry("10", "laptop, online"));
    await laptop.sync();
    await phone.sync();

    await expectSettledOn(
      entry("08", "shared") + entry("09", "phone, offline") + entry("10", "laptop, online"),
    );
  });

  it("keeps both notes when both start the day offline", async () => {
    await phone.write(entry("09", "phone"));
    await laptop.write(entry("08", "laptop"));
    await phone.sync();
    await laptop.sync();

    await expectSettledOn(entry("08", "laptop") + entry("09", "phone"));
  });

  it("keeps both versions of an entry edited on both", async () => {
    await phone.write(entry("08", "<div>title</div><div>text</div>"));
    await phone.sync();
    await laptop.sync();

    await laptop.write(entry("08", "<div>title</div><div>laptop</div>"));
    await phone.write(entry("08", "<div>title</div><div>phone</div>"));
    await laptop.sync();
    await phone.sync();

    await expectSettledOn(entry("08", "<div>title</div><div>phone</div><div>laptop</div>"));
  });

  it("keeps both texts when one stays online and the other reconnects", async () => {
    await phone.write(entry("08", "shared"));
    await phone.sync();
    await laptop.sync();
    const goOffline = await phone.goOnline();

    await laptop.write(entry("08", "shared") + entry("09", "laptop, offline"));
    await phone.write(entry("08", "shared") + entry("10", "phone, online"));
    await waitFor(() => expect(onServer()).toContain("phone, online"));
    await laptop.sync();

    const both = entry("08", "shared") + entry("09", "laptop, offline") + entry("10", "phone, online");
    await waitFor(async () => expect(await phone.text()).toBe(both));
    await goOffline();
    await expectSettledOn(both);
  });

  it("does not let a realtime event replace a note the server refused", async () => {
    rows.push(noteRow(1, "other", entry("08", "theirs")));
    await phone.write(entry("09", "mine"));
    const goOffline = await phone.goOnline();
    expect(createUnsentNotes(phone.id).has(day)).toBe(true);

    // Another device writes the note again with a key the phone has
    await laptop.sync(cryptoWith("known", "other"));
    await laptop.write(entry("08", "theirs") + entry("10", "more"));
    await laptop.sync(cryptoWith("known", "other"));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await phone.text()).toBe(entry("09", "mine"));

    await goOffline();
    await expectSettledOn(entry("08", "theirs") + entry("09", "mine") + entry("10", "more"));
    expect(createUnsentNotes(phone.id).has(day)).toBe(false);
  });

  it.each([
    ["the same text", entry("08", "shared")],
    ["all local text and more", entry("08", "shared") + entry("09", "more")],
  ])("clears the sync error when the server already has %s", async (_, onServerText) => {
    rows.push(noteRow(1, "other", onServerText));
    await phone.write(entry("08", "shared"));
    await phone.sync();
    expect(createUnsentNotes(phone.id).has(day)).toBe(true);

    await phone.sync(cryptoWith("known", "other"));
    expect(createUnsentNotes(phone.id).has(day)).toBe(false);
    await expectSettledOn(onServerText);
  });

  it("clears the sync error when the refused note was deleted here", async () => {
    rows.push(noteRow(1, "other", entry("08", "theirs")));
    await phone.write(entry("09", "mine"));
    await phone.sync();
    await phone.repo.delete(day);

    await phone.sync(cryptoWith("known", "other"));
    expect(createUnsentNotes(phone.id).has(day)).toBe(false);
    await expectSettledOn(entry("08", "theirs"));
  });

  it("merges a note that arrives while the first text of the day is saved", async () => {
    const theirs = { date: day, content: entry("08", "theirs"), updatedAt: new Date().toISOString(), isDeleted: false };
    vi.spyOn(phone.db.notes, "findOne").mockImplementationOnce(
      () => ({ exec: async () => { await phone.db.notes.insert(theirs); return null; } }) as never,
    );
    await phone.repo.save(day, entry("09", "mine"), undefined, "");
    expect(await phone.text()).toBe(entry("08", "theirs") + entry("09", "mine"));
  });

  it("can write a day again after another device deleted it", async () => {
    await phone.write(entry("08", "old"));
    await phone.sync();
    await laptop.sync();
    await laptop.repo.delete(day);
    await laptop.sync();
    await phone.sync();
    expect(await phone.text()).toBeUndefined();

    await phone.write(entry("09", "new"));
    await expectSettledOn(entry("09", "new"));
  });

  it("does not bring back an entry that one device deleted", async () => {
    await phone.write(entry("08", "keep") + entry("09", "delete me"));
    await phone.sync();
    await laptop.sync();

    await phone.write(entry("08", "keep"));
    await laptop.write(entry("08", "keep") + entry("09", "delete me") + entry("10", "new"));
    await laptop.sync();
    await phone.sync();

    await expectSettledOn(entry("08", "keep") + entry("10", "new"));
  });

  it("keeps text written on one device when the other deleted the note", async () => {
    await phone.write(entry("08", "shared"));
    await phone.sync();
    await laptop.sync();

    await laptop.repo.delete(day);
    await laptop.sync();
    await phone.write(entry("08", "shared") + entry("09", "phone"));
    await phone.sync();

    await expectSettledOn(entry("08", "shared") + entry("09", "phone"));
  });

  it.each([
    ["older", "2020-01-01T00:00:00.000Z"],
    ["newer", "2090-01-01T00:00:00.000Z"],
  ])("merges a note once the key of the %s server version arrives", async (_, updatedAt) => {
    rows.push({
      ...noteRow(1, "other", entry("08", "<div>one</div><div>two</div>")),
      updated_at: updatedAt,
    });
    await phone.write(entry("09", "<div>three</div><div>four</div>") + entry("10", "untouched"));
    await phone.sync();
    expect(createUnsentNotes(phone.id).has(day)).toBe(true);

    // Text that was not touched since then must not look deleted
    await phone.write(entry("09", "<div>three</div><div>four!</div>") + entry("10", "untouched"));
    await phone.sync(cryptoWith("known", "other"));

    expect(createUnsentNotes(phone.id).has(day)).toBe(false);
    await expectSettledOn(
      entry("08", "<div>one</div><div>two</div>") +
        entry("09", "<div>three</div><div>four!</div>") +
        entry("10", "untouched"),
    );
  });

  it("clears the sync error without another edit once the key arrives", async () => {
    rows.push(noteRow(1, "other", entry("08", "theirs")));
    await phone.write(entry("09", "mine"));
    await phone.sync();

    await phone.sync(cryptoWith("known", "other"));
    expect(createUnsentNotes(phone.id).has(day)).toBe(false);
    await expectSettledOn(entry("08", "theirs") + entry("09", "mine"));
  });
});

describe("noteConflictHandler", () => {
  const sunny = { icon: "sun", temperatureHigh: 20, temperatureLow: 10, unit: "C" as const, city: "Rome" };
  const base = {
    date: day,
    content: entry("08", "one"),
    updatedAt: "2024-01-01T08:00:00.000Z",
    isDeleted: false,
    _deleted: false,
    weather: null,
  };

  it("keeps weather from one side and text from the other", async () => {
    const theirs = { ...base, content: base.content + entry("09", "two"), updatedAt: "2024-01-01T09:00:00.000Z" };
    const merged = await noteConflictHandler.resolve(
      { assumedMasterState: base, newDocumentState: { ...base, weather: sunny }, realMasterState: theirs },
      "",
    );
    expect(merged).toMatchObject({ content: theirs.content, weather: sunny });
    // Otherwise a device that still has `theirs` could overwrite the merged note
    expect(Date.parse(merged.updatedAt)).toBeGreaterThan(Date.parse(theirs.updatedAt));
  });

  it("does not take text for deleted if the server version is older than the common one", async () => {
    const theirs = { ...base, content: entry("07", "zero"), updatedAt: "2024-01-01T07:00:00.000Z" };
    const mine = { ...base, content: base.content + entry("09", "two") };
    const merged = await noteConflictHandler.resolve(
      { assumedMasterState: base, newDocumentState: mine, realMasterState: theirs },
      "",
    );
    expect(merged.content).toBe(theirs.content + mine.content);
  });

  it("lets new text win over a deleted note, and keeps the text of a deleted note", async () => {
    const later = "2024-01-01T09:00:00.000Z";
    const deleted = { ...base, content: "", isDeleted: true, _deleted: true, updatedAt: later };
    const written = { ...base, content: base.content + entry("09", "two") };
    expect(
      await noteConflictHandler.resolve(
        { assumedMasterState: base, newDocumentState: written, realMasterState: deleted },
        "",
      ),
    ).toMatchObject({ content: entry("09", "two"), isDeleted: false, _deleted: false });
    expect(
      await noteConflictHandler.resolve(
        {
          assumedMasterState: base,
          newDocumentState: { ...base, isDeleted: true },
          realMasterState: { ...base, updatedAt: later },
        },
        "",
      ),
    ).toMatchObject({ content: base.content, isDeleted: true });
  });

  it("takes the server version as it is when this device changed nothing", async () => {
    const theirs = { ...base, content: "theirs", updatedAt: "2024-01-01T09:00:00.000Z" };
    const input = { assumedMasterState: base, newDocumentState: base, realMasterState: theirs };
    expect(await noteConflictHandler.resolve(input, "")).toBe(theirs);
  });
});

describe("a change from another device while a note is open", () => {
  const services = { supabase: null } as unknown as ServiceContextValue;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ServiceContext.Provider value={services}>{children}</ServiceContext.Provider>
  );
  const start = entry("08", "one");
  let db: AppDatabase;
  let journalId: string;

  beforeEach(async () => {
    journalId = `open-${newId()}`;
    db = await createAppDatabase(journalId);
    await new RxDBNoteRepository(db).save(day, start);
  });
  afterEach(async () => {
    await db.close();
  });

  async function openNote() {
    const keyring = new Map<string, CryptoKey>();
    const view = renderHook(
      () =>
        useNoteRepository({
          mode: AppMode.Local, journalId, vaultKey: null, keyring, activeKeyId: null, date: day, year: 2024,
        }),
      { wrapper },
    );
    await waitFor(() => expect(view.result.current.content).toBe(start));
    return view;
  }
  const stored = async () => (await db.notes.findOne(day).exec())?.content;
  const receive = async (content: string) => {
    await (await db.notes.findOne(day).exec())?.incrementalPatch({ content });
  };

  it("is kept when it arrives before an edit is saved", async () => {
    const view = await openNote();
    act(() => view.result.current.setContent(start + entry("09", "mine"), start));
    await receive(start + entry("10", "theirs"));

    const both = start + entry("09", "mine") + entry("10", "theirs");
    await waitFor(async () => expect(await stored()).toBe(both), { timeout: 3000 });
    await waitFor(() => expect(view.result.current.content).toBe(both));
    expect(view.result.current.hasEdits).toBe(false);
    view.unmount();
  });

  it("is kept when an editor that did not show it saves", async () => {
    const view = await openNote();
    const theirs = start + entry("10", "theirs");
    await act(() => receive(theirs));
    await waitFor(() => expect(view.result.current.content).toBe(theirs));

    act(() => view.result.current.setContent(start + entry("09", "mine"), start));
    act(() => view.result.current.setContent(start + entry("09", "mine!"), start + entry("09", "mine")));

    const both = start + entry("09", "mine!") + entry("10", "theirs");
    await waitFor(async () => expect(await stored()).toBe(both), { timeout: 3000 });
    view.unmount();
  });

  it("does not look deleted after a failed save", async () => {
    const view = await openNote();
    vi.spyOn(RxDBNoteRepository.prototype, "save").mockResolvedValueOnce(err({ type: "IO", message: "full" }));
    const first = start + entry("09", "first");
    act(() => view.result.current.setContent(first, start));
    await waitFor(() => expect(view.result.current.noteError).not.toBeNull(), { timeout: 3000 });

    act(() => view.result.current.setContent(first + entry("10", "second"), first));
    const all = first + entry("10", "second");
    await waitFor(async () => expect(await stored()).toBe(all), { timeout: 3000 });
    await waitFor(() => expect(view.result.current.hasEdits).toBe(false));
    expect(view.result.current.content).toBe(all);
    view.unmount();
    vi.restoreAllMocks();
  });

  it("is kept when typing goes on in an editor that does not show it yet", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    const keyring = new Map<string, CryptoKey>();
    const Editor = () => {
      const notes = useNoteRepository({
        mode: AppMode.Local, journalId, vaultKey: null, keyring, activeKeyId: null, date: day, year: 2024,
      });
      return <EditorHarness content={notes.content} onChange={notes.setContent} />;
    };
    const view = render(<Editor />, { wrapper });
    const editor = view.getByTestId("editor");
    await waitFor(() => expect(editor.textContent).toBe("one"));
    const type = (text: string) => {
      const line = document.createElement("div");
      line.textContent = text;
      editor.append(line);
      fireEvent.input(editor);
    };

    type("mine");
    await waitFor(async () => expect(await stored()).toContain("mine"), { timeout: 3000 });
    await act(() => receive(`${start}<div>mine</div>${entry("10", "theirs")}`));
    expect(editor.textContent).not.toContain("theirs");
    type("mine again");

    const all = `${start}<div>mine</div><div>mine again</div>${entry("10", "theirs")}`;
    await waitFor(async () => expect(await stored()).toBe(all), { timeout: 3000 });
    view.unmount();
    const reopened = render(<Editor />, { wrapper });
    await waitFor(() => expect(reopened.getByTestId("editor").textContent).toBe("oneminemine againtheirs"));
    reopened.unmount();
    vi.unstubAllGlobals();
  });

  it("is kept when the note is closed before the edit is saved", async () => {
    const view = await openNote();
    act(() => view.result.current.setContent(start + entry("09", "mine"), start));
    await receive(start + entry("10", "theirs"));
    view.unmount();
    await waitFor(async () =>
      expect(await stored()).toBe(start + entry("09", "mine") + entry("10", "theirs")),
    );
  });
});
