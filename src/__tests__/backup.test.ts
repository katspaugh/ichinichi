// @vitest-environment jsdom
import { Blob as NodeBlob } from "node:buffer";
import { createAppDatabase } from "../storage/rxdb/database";
import { makeBackup, readBackup, restoreBackup } from "../storage/backup";
import { parseBackup } from "../storage/parsers";
import { currentJournal } from "../storage/journal";

const date = "11-03-2025";
const now = new Date().toISOString();
const note = {
  date,
  content: '<div data-section-type="run">Hello<img data-image-id="abc"></div>',
  updatedAt: now,
  isDeleted: false,
};
const image = {
  id: "abc",
  noteDate: date,
  type: "inline" as const,
  filename: "pic.png",
  mimeType: "image/png",
  size: 3,
  width: 1,
  height: 1,
  createdAt: now,
  isDeleted: false,
};

it("keeps the previous journal offline, ignoring unrelated storage", () => {
  localStorage.clear();
  expect(currentJournal()).toBe("local");
  const id = "12345678-1234-1234-1234-123456789abc";
  localStorage.setItem(
    "sb-qwoliodtvhxxyrhqysnd-auth-token",
    JSON.stringify({ user: { id } }),
  );
  expect(currentJournal()).toBe(id);
  localStorage.setItem("ichinichi_original_local", "1");
  expect(currentJournal()).toBe("local");
  localStorage.clear();
});

it("round trips notes and attachments, repairs missing blobs and keeps local edits", async () => {
  vi.stubGlobal("Blob", NodeBlob);
  const a = await createAppDatabase("source", { memory: true });
  const b = await createAppDatabase("target", { memory: true });
  try {
    await a.notes.insert(note);
    const doc = await a.images.insert(image);
    expect((await makeBackup(a)).missing).toBe(1);
    await doc.putAttachment({
      id: "blob",
      data: new Blob(["abc"]),
      type: image.mimeType,
    });
    const { file, missing } = await makeBackup(a);
    expect(missing).toBe(0);
    await expect(readBackup(file.slice(0, -1))).rejects.toThrow();
    await expect(
      readBackup(new Blob([file.slice(0, -1), "z"])),
    ).rejects.toThrow();
    const backup = await readBackup(file);
    await b.images.insert(image);
    await restoreBackup(b, backup);
    expect((await b.notes.findOne(date).exec())?.sectionTypes).toEqual(["run"]);
    expect(
      await (
        await (await b.images.findOne("abc").exec())
          ?.getAttachment("blob")
          ?.getData()
      )?.text(),
    ).toBe("abc");
    await b.notes.upsert({ ...note, content: "newer" });
    expect((await restoreBackup(b, backup)).skipped).toBe(1);
    expect((await b.notes.findOne(date).exec())?.content).toBe("newer");
  } finally {
    await a.close();
    await b.close();
    vi.unstubAllGlobals();
  }
});

it("rejects invalid dates, duplicate records and unsupported formats", () => {
  const valid = { format: "ichinichi-1", notes: [note], images: [] };
  expect(parseBackup({ ...valid, format: "unknown" })).toBeNull();
  expect(parseBackup({ ...valid, notes: [note, note] })).toBeNull();
  expect(
    parseBackup({ ...valid, notes: [{ ...note, date: "31-02-2025" }] }),
  ).toBeNull();
  expect(
    parseBackup({
      ...valid,
      notes: [
        {
          ...note,
          content:
            '<img onerror="bad()" data-image-id="abc"><script>bad()</script>',
        },
      ],
    })?.notes[0].content,
  ).toBe('<img data-image-id="abc">');
});
