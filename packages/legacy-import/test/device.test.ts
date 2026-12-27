import { Effect, Redacted } from "effect";
import { runTest } from "@ichinichi/testing";
import { describe, expect, it, vi } from "vitest";
import { readDevice } from "../src/reader";
import { golden, installDevice, LOCAL_PASSWORD, rowsOf, type Golden, type Loose } from "./oldApp";

const ACCOUNT = "11111111-2222-4333-8444-555555555555";
const UNIFIED = "dailynotes-unified";

/** Reads a device after `change` was made to what the old app left there. */
async function read(change: (golden: Golden) => void = () => {}, password?: string) {
  const old = golden();
  change(old);
  await installDevice(old);
  return runTest(readDevice(password === undefined ? null : Redacted.make(password)));
}

const notesOf = ({ journals }: Awaited<ReturnType<typeof read>>) =>
  journals.flatMap(({ notes }) => notes);
const unreadOf = ({ journals }: Awaited<ReturnType<typeof read>>) =>
  journals.flatMap(({ unreadNotes }) => unreadNotes);
const reasonFor = (device: Awaited<ReturnType<typeof read>>, date: string) =>
  unreadOf(device).find((note) => note.date === date)?.reason;

describe("a device where the old app was used", () => {
  it("gives every note, whichever key sealed it", async () => {
    const device = await read();
    expect(unreadOf(device)).toEqual([]);
    expect(device.isLocked).toBe(false);
    expect(
      notesOf(device)
        .map(({ day, blocks, isDeleted }) => [day, blocks.join(""), isDeleted])
        .sort(),
    ).toEqual([
      ["01-03-2026", expect.stringContaining("sealed with the local key"), false],
      ["02-03-2026", "<p>sealed with a key from the keyring</p>", false],
      ["03-03-2026", "<p>deleted, can be restored</p>", true],
      ["04-03-2026", "<p>sealed with the cached cloud key</p>", false],
      ["05-03-2026", "<p>sealed with the device key</p>", false],
      ["10-03-2026", expect.stringContaining("5 km"), false],
      ["11-03-2026", "<p>deleted in the newer database</p>", true],
      ["20-03-2026", "<p>before section types</p>", false],
      ["23-03-2026", "<p>never uploaded</p>", false],
      ["24-03-2026", "<p>the same everywhere</p><p>only on this device</p>", false],
    ]);
  });

  it("keeps weather and the time of the last edit", async () => {
    const [note] = notesOf(await read()).filter(({ day }) => day === "01-03-2026");
    expect(note.weather).toEqual({
      icon: "☀️",
      temperatureHigh: 12,
      temperatureLow: 3.5,
      unit: "C",
      city: "Köln",
    });
    expect(note.updatedAt).toBe(Date.parse("2026-03-01T18:00:00.000Z"));
  });

  it("reads sealed and plain images", async () => {
    const { journals } = await read();
    const images = journals.flatMap((journal) => journal.images);
    expect(images.map(({ name, type }) => [name, type]).sort()).toEqual([
      ["cat.png", "image/png"],
      ["dog.png", "image/png"],
    ]);
    for (const { name, bytes } of images) {
      const text = Buffer.from(await runTest(bytes)).toString("latin1");
      expect(text.slice(1, 4)).toBe("PNG");
      expect(text.at(-1)).toBe(name === "cat.png" ? "A" : "B");
    }
  });

  it("keeps the journals of different accounts apart", async () => {
    const { journals } = await read();
    expect(new Set(journals.map(({ id }) => id))).toEqual(new Set(["local", ACCOUNT]));
  });

  it("does not care whether the old app says that a note was synced", async () => {
    const marked = await read((old) => {
      for (const { value } of rowsOf(old, UNIFIED, "note_meta")) {
        const time = "2026-04-01T00:00:00.000Z";
        Object.assign(value, { remoteId: "1", serverUpdatedAt: time, lastSyncedAt: time });
      }
    });
    expect(notesOf(marked)).toEqual(notesOf(await read()));
  });

  it("knows which account an old sealed database belongs to", async () => {
    const { journals } = await read((old) => {
      old.localStorage.dailynote_account_users_v1 = JSON.stringify({ [ACCOUNT]: "1" });
    });
    expect(journals.find(({ notes }) => notes.some(({ day }) => day === "01-03-2026"))?.id).toBe(
      ACCOUNT,
    );
  });

  it.each([
    ["dailynote-2", ACCOUNT],
    ["dailynote-9", "account 9"],
  ])("reads the sealed database %s of another account", async (name, owner) => {
    const { journals } = await read((old) => {
      old.databases.find((database) => database.name === UNIFIED)!.name = name;
    });
    const journal = journals.find(({ notes }) => notes.some(({ day }) => day === "01-03-2026"))!;
    expect(journal).toMatchObject({ id: owner, unreadNotes: [], unreadDatabases: [] });
    expect(journal.notes).toHaveLength(5);
    expect((await runTest(journal.images[0].bytes)).length).toBeGreaterThan(60);
  });

  it("finds nothing on a device without the old app, and creates nothing", async () => {
    await installDevice({ databases: [], localStorage: {} });
    expect(await runTest(readDevice())).toMatchObject({ journals: [], isLocked: false });
    expect(await indexedDB.databases()).toEqual([]);
  });

  it("does not touch other databases", async () => {
    const open = await (async () => {
      const old = golden();
      old.databases.push({ name: "somebody-else", version: 1, stores: [] });
      await installDevice(old);
      return vi.spyOn(indexedDB, "open");
    })();
    await runTest(readDevice());
    expect(open.mock.calls.map(([name]) => name)).not.toContain("somebody-else");
    expect(open.mock.calls.filter(([name]) => /_rxdb_internal$/.test(name))).toEqual([]);
  });
});

describe("keys", () => {
  const forgetDevice = (old: Golden) => void (rowsOf(old, "dailynotes-vault", "keys").length = 0);

  it("asks for the local password when the device key is gone, and opens with it", async () => {
    const locked = await read(forgetDevice);
    expect(locked.isLocked).toBe(true);
    expect(reasonFor(locked, "01-03-2026")).toBe("NoKey");
    // What is not sealed is there all the same.
    expect(notesOf(locked).map(({ day }) => day)).toContain("10-03-2026");

    const opened = await read(forgetDevice, LOCAL_PASSWORD);
    expect(opened.isLocked).toBe(false);
    expect(notesOf(opened).map(({ day }) => day)).toContain("02-03-2026");
    // Only the device key could open the key of this one.
    expect(reasonFor(opened, "05-03-2026")).toBe("NoKey");
  });

  it("stays locked with a wrong password", async () => {
    expect((await read(forgetDevice, "wrong")).isLocked).toBe(true);
  });

  it("does not ask for a password when there is nothing sealed", async () => {
    const device = await read((old) => {
      forgetDevice(old);
      old.databases = old.databases.filter(({ name }) => name !== UNIFIED);
    });
    expect(device.isLocked).toBe(false);
  });

  it("asks for the password when only an image needs it", async () => {
    const onlyImage = (old: Golden) => {
      forgetDevice(old);
      rowsOf(old, UNIFIED, "notes").length = 0;
    };
    expect((await read(onlyImage)).isLocked).toBe(true);
    expect((await read(onlyImage, LOCAL_PASSWORD)).isLocked).toBe(false);
  });

  it("uses the good keys of a keyring with a damaged one", async () => {
    const device = await read((old) => {
      const ring = JSON.parse(old.localStorage.dailynote_keyring_v1);
      const damaged = { a: 5, b: { wrappedDek: "%", dekIv: "%" } };
      old.localStorage.dailynote_keyring_v1 = JSON.stringify({ ...damaged, ...ring });
    });
    expect(unreadOf(device)).toEqual([]);
  });

  it("uses the password when the copy for the device key is damaged", async () => {
    const device = await read((old) => {
      const meta = JSON.parse(old.localStorage.dailynote_vault_meta_v1);
      meta.wrapped.device = { iv: 5 };
      old.localStorage.dailynote_vault_meta_v1 = JSON.stringify(meta);
    }, LOCAL_PASSWORD);
    expect(unreadOf(device)).toEqual([]);
  });

  it("opens a note that names no key", async () => {
    const device = await read((old) => {
      for (const { value } of rowsOf(old, UNIFIED, "notes")) delete value.keyId;
    });
    expect(unreadOf(device)).toEqual([]);
  });

  it.each([
    ["not JSON", "{"],
    ["another version", JSON.stringify({ version: 2 })],
  ])("survives key settings that are %s", async (_name, text) => {
    const device = await read((old) => {
      old.localStorage.dailynote_vault_meta_v1 = text;
      old.localStorage.dailynote_keyring_v1 = text;
      old.localStorage.dailynote_account_users_v1 = text;
    });
    expect(reasonFor(device, "01-03-2026")).toBe("NoKey");
    expect(notesOf(device).map(({ day }) => day)).toContain("05-03-2026");
  });
});

describe("damaged rows are listed, and hide nothing else", () => {
  const damage = (
    change: (value: Loose) => unknown,
    database = UNIFIED,
    store = "notes",
    index = 0,
  ) =>
    read((old) => {
      const row = rowsOf(old, database, store)[index];
      row.value = change(row.value) ?? row.value;
    });

  it.each<[string, (value: Loose) => unknown]>([
    ["altered text", (note) => void (note.ciphertext = `AAAA${note.ciphertext.slice(4)}`)],
    ["cut text", (note) => void (note.ciphertext = note.ciphertext.slice(0, 8))],
    ["text that is not Base64", (note) => void (note.ciphertext = "%%%")],
    ["a missing nonce", (note) => void delete note.nonce],
    ["a wrong type", (note) => void (note.ciphertext = 5)],
  ])("a sealed note with %s", async (_name, change) => {
    const device = await damage(change);
    expect(unreadOf(device)).toEqual([
      expect.objectContaining({ date: "01-03-2026", reason: "Damaged" }),
    ]);
    expect(notesOf(device)).toHaveLength(9);
  });

  it("a date that does not exist", async () => {
    const device = await damage((note) => ({ ...note, date: "31-02-2026" }));
    expect(unreadOf(device)).toEqual([
      expect.objectContaining({ date: "31-02-2026", reason: "Damaged" }),
    ]);
  });

  it("a plain note without text", async () => {
    const device = await damage(
      (note) => void delete note.content,
      "rxdb-dexie-ichinichi-local--1--notes",
      "docs",
    );
    expect(unreadOf(device)).toEqual([
      expect.objectContaining({ date: "10-03-2026", reason: "Damaged" }),
    ]);
  });

  it("a day of which only the account has the text", async () => {
    const device = await damage((note) => ({ ...note, keyId: "stub", ciphertext: "", nonce: "" }));
    expect(reasonFor(device, "01-03-2026")).toBe("OnlyInCloud");
  });

  it("ignores weather it does not understand, and keeps the text", async () => {
    const device = await damage(
      (note) => void (note.weather = { icon: 1 }),
      "rxdb-dexie-ichinichi-local--1--notes",
      "docs",
    );
    expect(notesOf(device).find(({ day }) => day === "10-03-2026")).toMatchObject({
      weather: null,
    });
  });

  it("an image with an incomplete description, which the old app shows too", async () => {
    const { journals } = await read((old) => {
      const [row] = rowsOf(old, UNIFIED, "image_meta");
      row.value = { id: row.value.id, noteDate: "01-03-2026", width: "4" };
    });
    const image = journals.flatMap(({ images }) => images).find(({ name }) => name === "")!;
    expect(image).toMatchObject({ type: "application/octet-stream", width: 0 });
    expect((await runTest(image.bytes)).length).toBeGreaterThan(60);
  });

  it("an image that is damaged or lost", async () => {
    const reasons: string[] = [];
    for (const change of [
      (old: Golden) => void (rowsOf(old, UNIFIED, "images")[0].value.nonce = "AAAAAAAAAAAAAAAA"),
      (old: Golden) => void (rowsOf(old, UNIFIED, "images").length = 0),
    ]) {
      const { journals } = await read(change);
      const cat = journals.flatMap(({ images }) => images).find(({ name }) => name === "cat.png")!;
      reasons.push((await runTest(Effect.flip(cat.bytes))).reason);
    }
    expect(reasons).toEqual(["Damaged", "Missing"]);
  });

  it("a database that cannot be opened", async () => {
    await installDevice(golden());
    const { open } = indexedDB;
    vi.spyOn(indexedDB, "open").mockImplementation((name) => {
      if (name === UNIFIED) throw new Error("broken");
      return open.call(indexedDB, name);
    });
    const { journals } = await runTest(readDevice());
    expect(journals.flatMap(({ unreadDatabases }) => unreadDatabases)).toEqual([UNIFIED]);
    expect(journals.flatMap(({ notes }) => notes)).toHaveLength(5);
  });

  it("a database that is gone since it was listed, and does not create it", async () => {
    await installDevice(golden());
    const listed = await indexedDB.databases();
    vi.spyOn(indexedDB, "databases").mockResolvedValueOnce([...listed, { name: "dailynote-7" }]);
    const { journals } = await runTest(readDevice());
    expect(journals.flatMap(({ unreadDatabases }) => unreadDatabases)).toEqual(["dailynote-7"]);
    expect(await indexedDB.databases()).toEqual(listed);
  });

  it("says so if the browser cannot list its databases", async () => {
    await installDevice(golden());
    vi.spyOn(indexedDB, "databases").mockRejectedValue(new Error("no"));
    expect(await runTest(Effect.flip(readDevice()))).toMatchObject({ _tag: "OldDataUnavailable" });
  });
});

describe("text that the old app's database does not have yet", () => {
  const DAY = "10-03-2026";
  const keep = (old: Golden, name: string, edit: unknown, journal = "local", tab = "tab1") => {
    old.localStorage[`dailynote_unsaved_edit_v1_ichinichi-${journal}_${name}_${tab}`] =
      typeof edit === "string" ? edit : JSON.stringify(edit);
  };
  const rowOf = (old: Golden) =>
    rowsOf(old, "rxdb-dexie-ichinichi-local--1--notes", "docs").find(
      ({ value }) => value.date === DAY,
    )!.value;
  /** What is found of a day, with `<p>` for every line. */
  const found = async (change: (old: Golden) => void, date = DAY, id = "local") => {
    const device = await read(change);
    const notes = device.journals
      .filter((journal) => journal.id === id)
      .flatMap((journal) => journal.notes)
      .filter(({ day }) => day === date);
    expect(notes).toHaveLength(1);
    return notes[0];
  };

  it("replaces the text it was made from", async () => {
    const note = await found((old) => {
      const row = rowOf(old);
      Object.assign(row, { content: "<p>one</p><p>two</p>", isDeleted: false });
      keep(old, DAY, { date: DAY, base: row.content, content: "<p>one</p><p>two and more</p>" });
    });
    expect(note.blocks).toEqual(["<p>one</p>", "<p>two and more</p>"]);
    expect(note.isDeleted).toBe(false);
  });

  it("is a note of its own on a day without one, or without any database", async () => {
    const date = "11-03-2026";
    const edit = { date, base: "<p>lost</p>", content: "<p>lost</p><p>new</p>" };
    const blocks = ["<p>lost</p>", "<p>new</p>"];
    expect(await found((old) => keep(old, date, edit), date)).toMatchObject({ blocks });
    const alone = await found((old) => keep(old, date, edit, "somebody"), date, "somebody");
    expect(alone).toMatchObject({ blocks });
  });

  it("is merged if the database has moved on, and keeps the weather", async () => {
    const weather = { icon: "sun", temperatureHigh: 9, temperatureLow: 1, unit: "C", city: "Berlin" };
    const note = await found((old) => {
      Object.assign(rowOf(old), { content: "<p>here</p><p>one</p>", isDeleted: false, weather });
      keep(old, DAY, { date: DAY, base: "<p>one</p>", content: "<p>one</p><p>there</p>" });
    });
    expect(note.blocks).toEqual(["<p>here</p>", "<p>one</p>", "<p>there</p>"]);
    expect(note.weather).toMatchObject({ city: "Berlin" });
  });

  it("counts an unfinished entry last, which was made from the edit before", async () => {
    const note = await found((old) => {
      Object.assign(rowOf(old), { content: "<p>one</p>", isDeleted: false });
      const base = "<p>one</p><p>two</p>";
      keep(old, "draft", { date: DAY, base, content: `${base}<p>three</p>` });
      keep(old, DAY, { date: DAY, base: "<p>one</p>", content: base });
    });
    expect(note.blocks).toEqual(["<p>one</p>", "<p>two</p>", "<p>three</p>"]);
  });

  it("keeps what two tabs have written", async () => {
    const note = await found((old) => {
      Object.assign(rowOf(old), { content: "<p>one</p>", isDeleted: false });
      keep(old, DAY, { date: DAY, base: "<p>one</p>", content: "<p>one</p><p>a</p>" }, "local", "a");
      keep(old, DAY, { date: DAY, base: "<p>one</p>", content: "<p>one</p><p>b</p>" }, "local", "b");
    });
    expect([...note.blocks].sort()).toEqual(["<p>a</p>", "<p>b</p>", "<p>one</p>"]);
  });

  it("deletes a note that was cleared, so that it can be restored", async () => {
    const note = await found((old) => {
      Object.assign(rowOf(old), { content: "<p>one</p>", isDeleted: false });
      keep(old, DAY, { date: DAY, base: "<p>one</p>", content: "" });
    });
    expect(note).toMatchObject({ blocks: ["<p>one</p>"], isDeleted: true });
  });

  it("is listed if it cannot be read, and the rest is still found", async () => {
    const intact = await read();
    const device = await read((old) => {
      keep(old, DAY, "{");
      keep(old, "31-02-2026", { date: "31-02-2026", base: "", content: "<p>x</p>" });
    });
    expect(notesOf(device)).toEqual(notesOf(intact));
    const added = unreadOf(device).filter(
      (note) => !unreadOf(intact).some((other) => other.date === note.date),
    );
    expect(added.map(({ date, reason }) => [date, reason]).sort()).toEqual([
      ["31-02-2026", "Damaged"],
      ["?", "Damaged"],
    ]);
  });
});
