import { readFileSync } from "node:fs";
import { BlobStore, JournalCrypto, type BlobId, type Envelope } from "@ichinichi/contracts";
import { layer as journalLayer } from "@ichinichi/journal";
import { FakeCrypto, MemoryRecordStore } from "@ichinichi/testing";
import { Effect, Layer, type Scope } from "effect";
import { IDBCursor, IDBDatabase, IDBFactory, IDBObjectStore } from "fake-indexeddb";
import { JSDOM } from "jsdom";
import { afterEach, vi } from "vitest";
import type { OldImage, OldJournal, OldNote } from "../src/oldJournal";
import { makeNote } from "../src/oldJournal";

/** For Node, which has no parser. Browsers do. */
globalThis.DOMParser = new JSDOM("").window.DOMParser;

/** Rows have many shapes, and tests damage them on purpose. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Loose = any;

/**
 * Written by the current app's own code (its vault, encryption, RxDB storage and
 * push code at commit 3cd9268) from invented notes, then dumped. So these tests do
 * not merely check that the reader agrees with somebody's idea of the format.
 * The keys were made for this file and open nothing else. See `golden.md`.
 */
export interface Golden {
  databases: Array<{
    name: string;
    version: number;
    stores: Array<{
      name: string;
      keyPath: string | null;
      autoIncrement: boolean;
      rows: Array<{ key: string; value: Loose }>;
    }>;
  }>;
  localStorage: Record<string, string>;
  cloud: {
    userId: string;
    notes: Array<Record<string, Loose>>;
    images: Array<Record<string, Loose>>;
    keyrings: Array<Record<string, Loose>>;
    /** Base64 by path. */
    files: Record<string, string>;
  };
}

export const golden = (): Golden =>
  JSON.parse(readFileSync(new URL("./golden.json", import.meta.url), "utf8"));

/** Rows of one store, for a test to damage. */
export const rowsOf = (from: Golden, database: string, store: string) =>
  from.databases.find(({ name }) => name === database)!.stores.find(({ name }) => name === store)!
    .rows;

const bytesOf = (base64: string) => new Uint8Array(Buffer.from(base64, "base64"));

/** Binary values are written as `{ $key }` and `{ $blob }`. */
async function revive(value: Loose): Promise<Loose> {
  if (Array.isArray(value)) return Promise.all(value.map(revive));
  if (!value || typeof value !== "object") return value;
  if ("$key" in value) {
    return crypto.subtle.importKey("raw", bytesOf(value.$key), "AES-GCM", false, value.usages);
  }
  if ("$blob" in value) return new Blob([bytesOf(value.$blob)], { type: value.type });
  const entries = Object.entries(value).map(async ([name, one]) => [name, await revive(one)]);
  return Object.fromEntries(await Promise.all(entries));
}

const answer = <A>(request: IDBRequest<A>) =>
  new Promise<A>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

function memoryStorage(values: Record<string, string>) {
  const items = new Map(Object.entries(values));
  return {
    getItem: (name: string) => items.get(name) ?? null,
    setItem: (name: string, value: string) => void items.set(name, value),
    removeItem: (name: string) => void items.delete(name),
    clear: () => items.clear(),
    items,
  };
}

/** A browser in which the old app was used. Undone after each test. */
export async function installDevice({
  databases,
  localStorage,
}: Pick<Golden, "databases" | "localStorage">) {
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("localStorage", memoryStorage(localStorage));
  for (const { name, version, stores } of databases) {
    const request = indexedDB.open(name, version);
    request.onupgradeneeded = () => {
      for (const { name: store, keyPath, autoIncrement } of stores) {
        request.result.createObjectStore(store, { keyPath, autoIncrement });
      }
    };
    const db = await answer(request);
    for (const { name: store, keyPath, rows } of stores) {
      for (const { key, value } of rows) {
        const row = await revive(value);
        const to = db.transaction(store, "readwrite").objectStore(store);
        await answer(keyPath === null ? to.put(row, key) : to.put(row));
      }
    }
    db.close();
  }
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Everything on the device: names, versions and contents. */
export async function snapshot(): Promise<unknown> {
  const all: Record<string, unknown> = {
    localStorage: [...(localStorage as unknown as { items: Map<string, string> }).items],
  };
  for (const { name, version } of await indexedDB.databases()) {
    const db = await answer(indexedDB.open(name!));
    const stores: Record<string, unknown> = {};
    for (const store of db.objectStoreNames) {
      const from = db.transaction(store).objectStore(store);
      const [keys, rows] = await Promise.all([answer(from.getAllKeys()), answer(from.getAll())]);
      const contents = rows.map(async (row) =>
        row?.data instanceof Blob ? { ...row, data: await row.data.bytes() } : row,
      );
      stores[store] = { keys, rows: await Promise.all(contents) };
    }
    db.close();
    all[name!] = { version, stores };
  }
  return all;
}

/**
 * Refuses and records everything that could change the device. The list must be
 * empty in the end, because an error thrown here might be caught on the way.
 */
export function forbidWrites(): string[] {
  const attempts: string[] = [];
  const refuse = (what: string) => {
    attempts.push(what);
    throw new Error(`Forbidden: ${what}`);
  };
  const forbid = (owner: Loose, ...methods: string[]) => {
    for (const method of methods) {
      vi.spyOn(owner, method).mockImplementation(() => refuse(method));
    }
  };
  forbid(IDBFactory.prototype, "deleteDatabase");
  forbid(IDBObjectStore.prototype, "put", "add", "delete", "clear", "createIndex", "deleteIndex");
  forbid(IDBCursor.prototype, "update", "delete");
  forbid(IDBDatabase.prototype, "createObjectStore", "deleteObjectStore");
  forbid(localStorage, "setItem", "removeItem", "clear");
  const { open } = IDBFactory.prototype;
  vi.spyOn(IDBFactory.prototype, "open").mockImplementation(function (
    this: IDBFactory,
    name,
    version,
  ) {
    if (version !== undefined) refuse("open with a version");
    const request = open.call(this, name);
    request.addEventListener("upgradeneeded", () => attempts.push("upgrade"));
    return request;
  });
  const { transaction } = IDBDatabase.prototype;
  vi.spyOn(IDBDatabase.prototype, "transaction").mockImplementation(function (
    this: IDBDatabase,
    stores,
    mode,
    ...rest
  ) {
    // The other mode, "versionchange", is what an upgrade runs in. See above.
    if (mode === "readwrite") refuse("readwrite transaction");
    return transaction.call(this, stores, mode, ...rest);
  });
  return attempts;
}

export const EMAIL = "somebody@example.com";
export const CLOUD_PASSWORD = "old cloud password";
export const LOCAL_PASSWORD = "old local password";
export const SERVER = { url: "https://old.example.com", publicKey: "public" };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/**
 * The old app's server. It gives out two rows at a time. `refused` lists every
 * request that a reader has no business sending.
 */
export function installServer(
  { userId, notes, images, keyrings, files }: Golden["cloud"],
  isDown: (path: string) => boolean = () => false,
) {
  const tables: Record<string, Array<Record<string, Loose>>> = {
    notes,
    note_images: images,
    user_keyrings: keyrings,
  };
  const refused: string[] = [];
  const requests: string[] = [];
  const respond = async (request: Request): Promise<Response> => {
    const { pathname, searchParams } = new URL(request.url);
    requests.push(`${request.method} ${pathname}`);
    if (isDown(pathname)) throw new TypeError("Failed to fetch");
    if (request.method === "POST" && pathname === "/auth/v1/token") {
      const { email, password } = await request.json();
      return email === EMAIL && password === CLOUD_PASSWORD
        ? json({
            access_token: "token",
            token_type: "bearer",
            expires_in: 3600,
            refresh_token: "refresh",
            user: {
              id: userId,
              email,
              aud: "authenticated",
              app_metadata: {},
              user_metadata: {},
              created_at: "",
            },
          })
        : json(
            { code: 400, error_code: "invalid_credentials", msg: "Invalid login credentials" },
            400,
          );
    }
    const isSignedIn = request.headers.get("authorization") === "Bearer token";
    if (request.method !== "GET" || !isSignedIn) {
      refused.push(`${request.method} ${pathname}`);
      return json({ message: "refused" }, 400);
    }
    const file = /^\/storage\/v1\/object\/note-images\/(.+)$/.exec(pathname)?.[1];
    if (file) {
      const content = files[decodeURIComponent(file)];
      return content === undefined
        ? json({ statusCode: "404", error: "not_found", message: "Object not found" }, 400)
        : new Response(bytesOf(content));
    }
    const table = tables[pathname.replace("/rest/v1/", "")];
    if (!table) {
      refused.push(`GET ${pathname}`);
      return json({ message: "no such table" }, 404);
    }
    const order = searchParams.get("order")!.replace(/\.asc$/, "");
    const after = searchParams.get(order)?.replace(/^gt\./, "") ?? "";
    const owner = searchParams.get("user_id");
    return json(
      table
        .filter((row) => `eq.${row.user_id}` === owner && row[order] > after)
        .sort((a, b) => (a[order] < b[order] ? -1 : 1))
        .slice(0, 2),
    );
  };
  vi.stubGlobal("fetch", async (input: RequestInfo, init?: RequestInit) =>
    respond(new Request(input, init)),
  );
  return { refused, requests };
}

/** Like the store's, and counts writes. The store's own fake is not merged yet. */
export function memoryBlobs() {
  const blobs = new Map<BlobId, Envelope>();
  const puts: BlobId[] = [];
  const service = BlobStore.of({
    put: (id, envelope) =>
      Effect.sync(() => {
        puts.push(id);
        if (!blobs.has(id)) blobs.set(id, envelope);
      }),
    get: (id) => Effect.sync(() => blobs.get(id) ?? null),
    listPending: Effect.sync(() => [...blobs.keys()]),
    markUploaded: () => Effect.void,
  });
  return { blobs, puts, service };
}

/** Like `runTest`, for a whole import, which takes too long for it on a busy computer. */
export const runImport = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>): Promise<A> =>
  Effect.runPromise(Effect.scoped(effect));
export const IMPORT_TIMEOUT = 30_000;

/** A new journal in memory. */
export const newJournal = (
  blobs: BlobStore["Service"] = memoryBlobs().service,
  sealing: Layer.Layer<JournalCrypto> = FakeCrypto.layer(),
) =>
  journalLayer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(MemoryRecordStore.layer, sealing, Layer.succeed(BlobStore, blobs)),
    ),
  );

/** One old note, made up without any storage. */
export function oldNote(date: string, content: string, more: Partial<OldNote> = {}): OldNote {
  const note = makeNote("device", { date, content, updatedAt: 1, isDeleted: false });
  if (!note) throw new Error(`${date} is not a day`);
  return { ...note, ...more };
}

export const oldImage = (id: string, bytes: OldImage["bytes"]): OldImage => ({
  id,
  name: `${id}.png`,
  type: "image/png",
  width: 4,
  height: 3,
  date: "01-03-2026",
  isDeleted: false,
  place: "device",
  bytes,
});

export const oldJournal = (more: Partial<OldJournal>): OldJournal => ({
  id: "local",
  notes: [],
  images: [],
  unreadNotes: [],
  unreadDatabases: [],
  ...more,
});
