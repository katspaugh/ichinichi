// @vitest-environment jsdom
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { ServiceContext, type ServiceContextValue } from "../../contexts/serviceContext";
import { AppMode } from "../../hooks/useAppMode";
import { useNoteRepository } from "../../hooks/useNoteRepository";
import { createE2eeService } from "../../services/e2eeService";
import { createAppDatabase, type AppDatabase } from "../../storage/rxdb/database";
import {
  createNotesPushHandler,
  createPullModifier,
  createPushModifier,
  startReplication,
  type ReplicationCrypto,
} from "../../storage/rxdb/replication";
import { createUnsentNotes } from "../../storage/unsentNotes";
import { SyncStatus } from "../../types";
import { cryptoWith, fakeSupabase, noteRow, type Row } from "../helpers/fakeSupabase";

const mine = {
  date: "01-01-2024",
  content: "mine",
  updatedAt: "2024-03-03T00:00:00.000Z",
  isDeleted: false,
};

describe("a local note whose server version cannot be decrypted", () => {
  let db: AppDatabase;
  let userId: string;
  beforeEach(async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    userId = `unsent-${Math.random().toString(36).slice(2)}`;
    db = await createAppDatabase(userId, { memory: true });
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await db.close();
  });

  async function syncOnce(rows: Row[], crypto: ReplicationCrypto, whileOnline?: () => Promise<unknown>) {
    const handle = startReplication(db, fakeSupabase(rows), crypto, userId);
    await handle.notes.awaitInitialReplication();
    await handle.notes.awaitInSync();
    await whileOnline?.();
    handle.cancel();
    await handle.notes.cancel();
    return (await db.notes.findOne(mine.date).exec())?.content;
  }

  it("is remembered as not uploaded, and neither version is lost", async () => {
    const rows = [noteRow(1, "other-device")];
    await db.notes.insert(mine);

    expect(await syncOnce(rows, cryptoWith("known"))).toBe("mine");
    expect(createUnsentNotes(userId).has(mine.date)).toBe(true);
    expect(atob(rows[0].ciphertext)).toBe("note 1");
  });

  it("is not overwritten when the key arrives later", async () => {
    const rows = [noteRow(1, "other-device")];
    await db.notes.insert(mine);
    await syncOnce(rows, cryptoWith("known"));

    expect(await syncOnce(rows, cryptoWith("known", "other-device"))).toBe("mine");
    expect(createUnsentNotes(userId).has(mine.date)).toBe(true);
  });

  it("is not overwritten when it is edited after the key arrived", async () => {
    const rows = [noteRow(1, "other-device")];
    await db.notes.insert(mine);
    await syncOnce(rows, cryptoWith("known"));
    await syncOnce(rows, cryptoWith("known", "other-device"));
    const note = await db.notes.findOne(mine.date).exec();
    await note?.patch({ content: "mine, edited", updatedAt: "2024-04-04T00:00:00.000Z" });

    expect(await syncOnce(rows, cryptoWith("known", "other-device"))).toBe("mine, edited");
    expect(createUnsentNotes(userId).has(mine.date)).toBe(true);
    expect(atob(rows[0].ciphertext)).toBe("note 1");
  });

  it("is found again if an earlier version of the app called it synced", async () => {
    // With a second note, the pull position is already past the unreadable one
    const rows = [noteRow(1, "other-device"), noteRow(2)];
    await db.notes.insert(mine);
    await syncOnce(rows, cryptoWith("known"));
    localStorage.clear();

    await syncOnce(rows, cryptoWith("known"), () =>
      waitFor(() => expect(createUnsentNotes(userId).dates()).toEqual([mine.date])),
    );
  });

  it("is kept when edited after the key arrived, even if the mark was lost", async () => {
    const rows = [noteRow(1, "other-device"), noteRow(2)];
    await db.notes.insert(mine);
    await syncOnce(rows, cryptoWith("known"));
    localStorage.clear();
    const note = await db.notes.findOne(mine.date).exec();
    await note?.patch({ content: "mine, edited", updatedAt: "2024-04-04T00:00:00.000Z" });

    expect(await syncOnce(rows, cryptoWith("known", "other-device"))).toBe("mine, edited");
  });

  it("is no longer marked once the server has that version", async () => {
    const rows: Row[] = [];
    await db.notes.insert(mine);
    await syncOnce(rows, cryptoWith("known"));
    createUnsentNotes(userId).add(mine.date);

    await syncOnce(rows, cryptoWith("known"));
    expect(createUnsentNotes(userId).has(mine.date)).toBe(false);
  });

  it("does not mark ordinary offline edits", async () => {
    const rows = [noteRow(2)];
    await syncOnce(rows, cryptoWith("known"));
    const note = await db.notes.findOne("02-01-2024").exec();
    await note?.patch({ content: "edited", updatedAt: "2024-04-04T00:00:00.000Z" });

    const marked: number[] = [];
    const sub = createUnsentNotes(userId).count$.subscribe((count) => marked.push(count));
    await syncOnce(rows, cryptoWith("known"), () => new Promise((resolve) => setTimeout(resolve, 200)));
    sub.unsubscribe();
    expect(marked).toEqual([0]);
    expect(atob(rows[0].ciphertext)).toBe("edited");
  });

  it("does not block the server version once the local note is gone", async () => {
    createUnsentNotes(userId).add(mine.date);

    expect(await syncOnce([noteRow(1)], cryptoWith("known"))).toBe("note 1");
    expect(createUnsentNotes(userId).has(mine.date)).toBe(false);
  });

  it("is protected if an earlier version of the app already called it synced", async () => {
    const rows = [noteRow(1, "other-device")];
    await db.notes.insert(mine);
    await syncOnce(rows, cryptoWith("known"));
    localStorage.clear();

    await syncOnce(rows, cryptoWith("known"));
    expect(await syncOnce(rows, cryptoWith("known", "other-device"))).toBe("mine");
  });

  it("does not affect other notes or other accounts", async () => {
    const rows = [noteRow(1, "other-device"), noteRow(2)];
    await db.notes.insert(mine);
    await db.notes.insert({ ...mine, date: "03-01-2024", content: "third" });
    await syncOnce(rows, cryptoWith("known"));

    expect((await db.notes.findOne("02-01-2024").exec())?.content).toBe("note 2");
    expect(rows.map((r) => atob(r.ciphertext))).toContain("third");
    expect(createUnsentNotes(userId).has("03-01-2024")).toBe(false);
    expect(createUnsentNotes("someone-else").has(mine.date)).toBe(false);
  });

  it("shows a sync error instead of Synced", async () => {
    const [known, lost] = await Promise.all(
      [0, 1].map(() =>
        crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]),
      ),
    );
    const sealed = await createE2eeService({ activeKeyId: "lost", getKey: () => lost }).encryptNoteContent({
      content: "theirs",
    });
    if (!sealed?.ciphertext) throw new Error("could not prepare the server note");
    const rows = [{ ...noteRow(1, "lost"), ciphertext: sealed.ciphertext, nonce: sealed.nonce }];
    const local = await createAppDatabase(userId + "-hook");
    await local.notes.insert(mine);

    const services = {
      supabase: fakeSupabase(rows),
      e2eeFactory: { create: createE2eeService },
    } as unknown as ServiceContextValue;
    const wrapper = ({ children }: { children: ReactNode }) => (
      <ServiceContext.Provider value={services}>{children}</ServiceContext.Provider>
    );
    const keyring = new Map([["known", known]]);
    const view = renderHook(
      () =>
        useNoteRepository({
          mode: AppMode.Cloud,
          journalId: userId + "-hook",
          vaultKey: known,
          keyring,
          activeKeyId: "known",
          date: null,
          year: 2024,
        }),
      { wrapper },
    );
    await waitFor(() => expect(createUnsentNotes(userId + "-hook").has(mine.date)).toBe(true));
    // Let the sync cycle finish: the last status is the one that stays on screen
    await new Promise((resolve) => setTimeout(resolve, 500));
    await waitFor(() => expect(view.result.current.syncStatus).toBe(SyncStatus.Error));
    expect(view.result.current.syncError).toMatch(/only on this device/);
    view.unmount();
    await local.close();
  });
});

describe("createUnsentNotes", () => {
  it("reports marks set in another tab", () => {
    const [here, otherTab] = [createUnsentNotes("tabs"), createUnsentNotes("tabs")];
    const counts: number[] = [];
    const sub = here.count$.subscribe((count) => counts.push(count));
    otherTab.add("01-01-2024");
    window.dispatchEvent(new StorageEvent("storage"));
    otherTab.add("02-01-2024");
    here.add("02-01-2024"); // Already stored, but not reported here yet
    sub.unsubscribe();
    expect(counts).toEqual([0, 1, 2]);
  });

  it("keeps marks for the session when storage is full", () => {
    const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    const unsent = createUnsentNotes("full");
    unsent.add("01-01-2024");
    expect(unsent.has("01-01-2024")).toBe(true);
    full.mockRestore();
  });
});

describe("createNotesPushHandler", () => {
  const push = (supabase: ReturnType<typeof fakeSupabase>, unsent = createUnsentNotes("push-test")) =>
    createNotesPushHandler(
      supabase,
      createPushModifier(cryptoWith("known")),
      createPullModifier(cryptoWith("known")),
      "push-test",
      unsent,
    );
  const row = { newDocumentState: { ...mine, _deleted: false } };

  it("fails, so that it is retried, when the server version cannot be fetched", async () => {
    const supabase = fakeSupabase([noteRow(1)]);
    const from = supabase.from.bind(supabase);
    supabase.from = ((table: string) =>
      Object.assign(from(table), {
        select: () => ({ eq: () => ({ limit: async () => ({ data: null, error: new Error("offline") }) }) }),
      })) as unknown as typeof supabase.from;
    await expect(push(supabase)([row])).rejects.toThrow("offline");
  });

  it("reports a version another device saved in the same millisecond", async () => {
    const rows = [{ ...noteRow(1), updated_at: mine.updatedAt }];
    const conflicts = await push(fakeSupabase(rows))([row]);
    expect(conflicts.map((note) => note.content)).toEqual(["note 1"]);
    expect(atob(rows[0].ciphertext)).toBe("note 1");
  });

  it("does not take its own earlier upload for a conflict", async () => {
    const rows = [noteRow(2)];
    const supabase = fakeSupabase(rows);
    const from = supabase.from.bind(supabase);
    let failures = 1;
    supabase.from = ((table: string) => {
      const query = from(table) as unknown as { select: () => unknown };
      const select = query.select;
      query.select = () => {
        if (failures-- > 0) throw new Error("offline");
        return select();
      };
      return query;
    }) as unknown as typeof supabase.from;
    const handler = push(supabase, createUnsentNotes("own-upload"));

    // The first note arrives, but the batch fails, so RxDB does not know that
    const other = { newDocumentState: { ...mine, date: "02-01-2024", _deleted: false } };
    await expect(handler([row, other])).rejects.toThrow("offline");
    const edited = { ...mine, content: "mine, edited", updatedAt: "2024-03-03T00:01:00.000Z", _deleted: false };
    expect(await handler([{ newDocumentState: edited }])).toEqual([]);
    expect(rows.map((r) => atob(r.ciphertext))).toContain("mine, edited");
  });

  it("uploads the note again when the server no longer has it", async () => {
    const rows: Row[] = [];
    const unsent = createUnsentNotes("push-test");
    unsent.add(mine.date);
    const conflicts = await push(fakeSupabase(rows), unsent)([
      { ...row, assumedMasterState: { ...mine, content: "before", _deleted: false } },
    ]);
    expect(conflicts).toEqual([]);
    expect(rows.map((r) => atob(r.ciphertext))).toEqual(["mine"]);
    expect(unsent.has(mine.date)).toBe(false);
  });
});
