# Where `golden.json` comes from

The old app's own code (commit 3cd9268) wrote it from invented notes: its vault,
encryption, RxDB storage and push code. The one exception is the layout of
`dailynotes-unified`, which today's code only reads. The script creates its stores
as `unifiedDb.ts` version 4 did, and fills them with the old encryption code.

A package may not import `src/`, so the script is kept here as text. To run it, save
it as `src/__tests__/golden.test.ts`, run `yarn vitest run src/__tests__/golden.test.ts`,
move `golden.json` from the root to this folder, and delete the script. Keys and
nonces are random, so the file differs each time, but the tests must still pass.

```ts
import "fake-indexeddb/auto";
import { writeFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { it } from "vitest";
import { addRxPlugin, createRxDatabase } from "rxdb/plugins/core";
import { getRxStorageDexie } from "rxdb/plugins/storage-dexie";

const dom = new JSDOM("", { url: "http://localhost" });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage });

const req = <T>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const b64 = (b: ArrayBuffer | Uint8Array) => Buffer.from(b as Uint8Array).toString("base64");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const png = (tail: string) => new Blob([PNG, tail], { type: "image/png" });
const uid = "11111111-2222-4333-8444-555555555555";

it("generates", async () => {
  const vault = await import("../storage/vault");
  const { computeKeyId } = await import("../storage/keyId");
  const { storeLocalWrappedKey } = await import("../storage/localKeyring");
  const { cacheCloudDek } = await import("../storage/cloudCache");
  const accounts = await import("../storage/accountStore");
  const { selectJournal } = await import("../storage/deviceJournal");
  const { createE2eeService } = await import("../services/e2eeService");
  const { createNoteCrypto } = await import("../domain/crypto/noteCrypto");
  const { createAppDatabase } = await import("../storage/rxdb/database");
  const { imageSchema, noteSchema } = await import("../storage/rxdb/schemas");
  const { RxDBNoteRepository } = await import("../storage/rxdb/noteRepository");
  const { RxDBImageRepository } = await import("../storage/rxdb/imageRepository");
  const repl = await import("../storage/rxdb/replication");
  const { unlockCloudVault } = await import("../services/vaultService");

  // The old code makes keys that cannot be exported. Put exportable ones there first.
  const open = (name: string, version: number, up: (db: IDBDatabase) => void) => { const r = indexedDB.open(name, version); r.onupgradeneeded = () => up(r.result); return req(r); };
  const vdb = await open("dailynotes-vault", 1, (db) => void db.createObjectStore("keys"));
  const device = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["wrapKey", "unwrapKey"]);
  await req(vdb.transaction("keys", "readwrite").objectStore("keys").put(device, "device"));
  vdb.close();

  const localKey = await vault.createVault("old local password");
  const localId = await computeKeyId(localKey);
  const second = await vault.generateDEK(); const secondId = await computeKeyId(second);
  await storeLocalWrappedKey(secondId, second, localKey);
  const cloudKey = await vault.generateDEK(); const cloudId = await computeKeyId(cloudKey);
  await cacheCloudDek(localKey, cloudKey);
  const deviceDek = await vault.generateDEK(); const deviceDekId = await computeKeyId(deviceDek);
  await vault.storeDeviceWrappedDEK(deviceDek);
  accounts.getOrCreateCurrentAccountId();

  const ring = new Map([[localId, localKey], [secondId, second], [cloudId, cloudKey], [deviceDekId, deviceDek]]);
  const e2ee = (active: string) => createE2eeService({ activeKeyId: active, getKey: (id) => ring.get(id) ?? null });
  const weather = { icon: "☀️", temperatureHigh: 12, temperatureLow: 3.5, unit: "C" as const, city: "Köln" };

  // ── dailynotes-unified, stores as in unifiedDb.ts version 4 ──
  const udb = await open("dailynotes-unified", 4, (db) => {
    db.createObjectStore("notes", { keyPath: "date" }); db.createObjectStore("note_meta", { keyPath: "date" });
    db.createObjectStore("images", { keyPath: "id" });
    db.createObjectStore("image_meta", { keyPath: "id" }).createIndex("noteDate", "noteDate");
    db.createObjectStore("sync_state", { keyPath: "id" }); db.createObjectStore("remote_note_index", { keyPath: "date" }).createIndex("year", "year");
  });
  const put = (s: string, v: unknown) => req(udb.transaction(s, "readwrite").objectStore(s).put(v));
  const imgA = "aaaaaaaa-0000-4000-8000-000000000001";
  const unote = async (date: string, keyId: string, content: string, w: typeof weather | null, deletedAt?: string) => {
    const sealed = (await e2ee(keyId).encryptNoteContent({ content, weather: w }))!;
    const updatedAt = `${date.split("-").reverse().join("-")}T18:00:00.000Z`;
    await put("notes", { version: 1, date, keyId: sealed.keyId, ciphertext: sealed.ciphertext, nonce: sealed.nonce, updatedAt });
    await put("note_meta", { date, revision: 1, remoteId: null, serverUpdatedAt: null, lastSyncedAt: null, pendingOp: null, ...(deletedAt && { deletedAt }) });
  };
  await unote("01-03-2026", localId, `<div>sealed with the local key</div><img data-image-id="${imgA}" alt="cat" width="4" height="3">`, weather);
  await unote("02-03-2026", secondId, "<p>sealed with a key from the keyring</p>", null);
  await unote("03-03-2026", localId, "<p>deleted, can be restored</p>", null, "2026-03-04T08:00:00.000Z");
  await unote("04-03-2026", cloudId, "<p>sealed with the cached cloud key</p>", null);
  await unote("05-03-2026", deviceDekId, "<p>sealed with the device key</p>", null);
  const sealedImage = (await e2ee(localId).encryptImageBlob(png("A")))!;
  await put("images", { ...sealedImage.record, id: imgA });
  await put("image_meta", { id: imgA, noteDate: "01-03-2026", type: "inline", filename: "cat.png", mimeType: "image/png", width: 4, height: 3, size: sealedImage.size, createdAt: "2026-03-01T18:00:00.000Z", sha256: sealedImage.sha256, keyId: localId, remotePath: null, serverUpdatedAt: null, pendingOp: "upload" });
  udb.close();

  // ── RxDB, journal without an account ──
  const local = await createAppDatabase("local");
  const notes = new RxDBNoteRepository(local); const images = new RxDBImageRepository(local);
  const up = await images.upload("10-03-2026", png("B"), "inline", "dog.png", { width: 40, height: 30 });
  if (!up.ok) throw up.error;
  await notes.save("10-03-2026", `loose &amp; <b>bold</b> text<hr data-timestamp="2026-03-10T09:00:00.000Z" data-label="9:00 AM" contenteditable="false"><div data-section-type="run">+run</div><div>5 km</div><div><img data-image-id="${up.value.id}" width="40" height="30"><br></div>`, weather);
  await notes.save("11-03-2026", "<p>deleted in the newer database</p>"); await notes.delete("11-03-2026");

  // ── RxDB, an account's journal, notes as before schema version 1 ──
  accounts.bindUserToAccount(uid, "2"); selectJournal(uid);
  const v0 = structuredClone(noteSchema) as any; v0.version = 0; delete v0.properties.sectionTypes;
  const old = await createRxDatabase({ name: `ichinichi-${uid}`, storage: getRxStorageDexie() });
  await old.addCollections({ notes: { schema: v0 }, images: { schema: imageSchema } });
  await (old as any).notes.insert({ date: "20-03-2026", content: "<p>before section types</p>", updatedAt: "2026-03-20T10:00:00.000Z", isDeleted: false, weather: null });
  const later = (date: string, content: string) => (old as any).notes.insert({ date, content, updatedAt: `${date.split("-").reverse().join("-")}T10:00:00.000Z`, isDeleted: false, weather: null });
  await later("23-03-2026", "<p>never uploaded</p>");
  await later("24-03-2026", "<p>the same everywhere</p><p>only on this device</p>");

  // ── Cloud, through the old push code ──
  const cloudKeys: unknown[] = [];
  const fake: any = { from: () => ({ select: () => ({ eq: async () => ({ data: [], error: null }) }), upsert: async (row: unknown) => (cloudKeys.push(row), { error: null }) }) };
  const unlocked = await unlockCloudVault({ supabase: fake, userId: uid, password: "old cloud password", localDek: cloudKey, localKeyring: new Map([[secondId, second]]) });
  await vault.storeDeviceWrappedDEK(deviceDek);
  const cloudE2ee = createE2eeService({ activeKeyId: unlocked.primaryKeyId!, getKey: (id) => ring.get(id) ?? null });
  let push = repl.createPushModifier(createNoteCrypto(cloudE2ee));
  const files: Record<string, string> = {};
  const pushImage = repl.createImagePushModifier(repl.createImageCryptoAdapter(cloudE2ee), { upload: async (path, blob) => { files[path] = b64(await blob.arrayBuffer()); return { ok: true, value: path }; }, download: async () => ({ ok: false, error: "" }) }, uid);
  const imgC = "cccccccc-0000-4000-8000-000000000003", imgD = "dddddddd-0000-4000-8000-000000000004";
  const at = (d: string) => ({ created_at: undefined, server_updated_at: null, deleted: false, revision: 1, user_id: uid, updated_at: d });
  const cnote = async (date: string, content: string, w: typeof weather | null, isDeleted = false) => ({ ...at(""), ...(await push({ date, content, weather: w, isDeleted, updatedAt: `${date.split("-").reverse().join("-")}T20:00:00.000Z` })) });
  const cloudNotes = [
    await cnote("21-03-2026", `<p>from the cloud</p><p><img data-image-id="${imgC}"><img data-image-id="${imgD}"></p>`, { ...weather, unit: "C" }),
    await cnote("22-03-2026", "<p>deleted in the cloud</p>", null, true),
    await cnote("24-03-2026", "<p>the same everywhere</p><p>only in the cloud</p>", null),
  ];
  // Sealed with a key that neither the account nor this device has any more.
  const lost = await vault.generateDEK(); const lostId = await computeKeyId(lost);
  push = repl.createPushModifier(createNoteCrypto(createE2eeService({ activeKeyId: lostId, getKey: () => lost })));
  cloudNotes.push(await cnote("23-03-2026", "<p>nobody can read this</p>", null), await cnote("25-03-2026", "<p>nor this</p>", null));
  const meta = (id: string, filename: string) => ({ id, noteDate: "21-03-2026", type: "inline" as const, filename, mimeType: "image/png", width: 10, height: 20, size: PNG.length + 1, createdAt: "2026-03-21T19:00:00.000Z", isDeleted: false });
  const rowC = { ...(await pushImage(meta(imgC, "c.png"), png("C"))), user_id: uid, deleted: false, ciphertext_path: null, storage_path: null };
  // Before the current path: raw ciphertext under userId/imageId, nonce and key only in the row.
  const rowD = { ...(await pushImage(meta(imgD, "d.png"), png("D"))), user_id: uid, deleted: false, ciphertext_path: `${uid}/${imgD}`, storage_path: `${uid}/${imgD}` };
  const envelope = JSON.parse(Buffer.from(files[`${uid}/21-03-2026/${imgD}.enc`], "base64").toString());
  delete files[`${uid}/21-03-2026/${imgD}.enc`]; files[`${uid}/${imgD}`] = envelope.ciphertext;

  // ── Dump ──
  const encode = async (v: any): Promise<unknown> => {
    if (v instanceof CryptoKey) return { $key: b64(await crypto.subtle.exportKey("raw", v)), usages: v.usages };
    if (v instanceof Blob) return { $blob: b64(await v.arrayBuffer()), type: v.type };
    if (Array.isArray(v)) return Promise.all(v.map(encode));
    if (v && typeof v === "object") return Object.fromEntries(await Promise.all(Object.entries(v).map(async ([k, x]) => [k, await encode(x)])));
    return v;
  };
  const databases = [];
  for (const { name, version } of (await indexedDB.databases()).filter((d) => !/^pubkey/.test(d.name!)).sort((a, b) => a.name! < b.name! ? -1 : 1)) {
    const db = await req(indexedDB.open(name!));
    const stores = [];
    for (const s of db.objectStoreNames) {
      const store = db.transaction(s).objectStore(s);
      const [keys, values] = await Promise.all([req(store.getAllKeys()), req(store.getAll())]);
      const isInternal = name!.endsWith("_rxdb_internal");
      stores.push({ name: s, keyPath: store.keyPath, autoIncrement: store.autoIncrement, rows: isInternal ? [] : await Promise.all(keys.map(async (key, i) => ({ key, value: await encode(values[i]) }))) });
    }
    db.close(); databases.push({ name, version, stores });
  }
  const localStorageDump = Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)]));
  writeFileSync("golden.json", JSON.stringify({ databases, localStorage: localStorageDump, cloud: { userId: uid, notes: cloudNotes, images: [rowC, rowD], keyrings: cloudKeys, files } }, null, 1) + "\n");
}, 60000);
```
