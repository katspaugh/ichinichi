import { readFileSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { BUILT, expect, test } from "./app";

/** What the old app itself wrote from invented notes. See `golden.md` beside it. */
const old = JSON.parse(
  readFileSync(
    new URL("../../../../packages/legacy-import/test/golden.json", import.meta.url),
    "utf8",
  ),
) as {
  readonly databases: ReadonlyArray<{
    readonly name: string;
    readonly version: number;
    readonly stores: ReadonlyArray<{
      readonly name: string;
      readonly keyPath: string | null;
      readonly autoIncrement: boolean;
      readonly rows: Array<{ readonly key: string; readonly value: unknown }>;
    }>;
  }>;
  readonly localStorage: Record<string, string>;
  readonly cloud: {
    readonly userId: string;
    readonly notes: ReadonlyArray<Record<string, unknown>>;
    readonly images: ReadonlyArray<Record<string, unknown>>;
    readonly keyrings: ReadonlyArray<Record<string, unknown>>;
    /** Base64 by path. */
    readonly files: Record<string, string>;
  };
};

// The browser has lost the key that opens notes without the old app's password.
old.databases.find(({ name }) => name === "dailynotes-vault")?.stores[0].rows.splice(0);

/** Leaves the old app's data in this browser, as if it had been used here. */
const installOldApp = (page: Page) =>
  page.evaluate(async ({ databases, localStorage: settings }) => {
    const answer = <A>(request: IDBRequest<A>) =>
      new Promise<A>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const bytes = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    // Keys and files are written as `{ $key }` and `{ $blob }`.
    const revive = async (value: unknown): Promise<unknown> => {
      if (Array.isArray(value)) return Promise.all(value.map(revive));
      if (!value || typeof value !== "object") return value;
      const { $key, usages, $blob, type } = value as Record<string, never>;
      if ($key) return crypto.subtle.importKey("raw", bytes($key), "AES-GCM", false, usages);
      if ($blob) return new Blob([bytes($blob)], { type });
      const parts = Object.entries(value).map(async ([name, one]) => [name, await revive(one)]);
      return Object.fromEntries(await Promise.all(parts));
    };
    for (const [name, value] of Object.entries(settings)) localStorage.setItem(name, value);
    for (const { name, version, stores } of databases) {
      const request = indexedDB.open(name, version);
      request.onupgradeneeded = () => {
        for (const { name: store, ...options } of stores) {
          const { keyPath, autoIncrement } = options;
          request.result.createObjectStore(store, { keyPath, autoIncrement });
        }
      };
      const database = await answer(request);
      for (const { name: store, keyPath, rows } of stores) {
        for (const { key, value } of rows) {
          const row = await revive(value);
          const to = database.transaction(store, "readwrite").objectStore(store);
          await answer(keyPath === null ? to.put(row, key) : to.put(row));
        }
      }
      database.close();
    }
  }, old);

/** Every database but the new app's, with its version and contents, and all settings. */
const oldData = (page: Page) =>
  page.evaluate(async () => {
    const answer = <A>(request: IDBRequest<A>) =>
      new Promise<A>((resolve) => (request.onsuccess = () => resolve(request.result)));
    const show = async (value: unknown): Promise<unknown> => {
      if (value instanceof Blob) return [value.type, ...new Uint8Array(await value.arrayBuffer())];
      if (value instanceof CryptoKey) return { ...value.algorithm, usages: value.usages };
      if (Array.isArray(value)) return Promise.all(value.map(show));
      if (!value || typeof value !== "object") return value;
      const parts = Object.entries(value).map(async ([name, one]) => [name, await show(one)]);
      return Object.fromEntries(await Promise.all(parts));
    };
    const found: unknown[] = [{ ...localStorage }];
    const databases = await indexedDB.databases();
    databases.sort((a, b) => ((a.name ?? "") < (b.name ?? "") ? -1 : 1));
    for (const { name = "", version } of databases) {
      // The new app's own.
      if (name.startsWith("sealed-journal/")) continue;
      // Also if it has no stores, like one that was created by accident.
      found.push({ name, version });
      const database = await answer(indexedDB.open(name));
      for (const store of database.objectStoreNames) {
        const from = database.transaction(store).objectStore(store);
        const [keys, rows] = await Promise.all([answer(from.getAllKeys()), answer(from.getAll())]);
        found.push({ name, store, keys, rows: await show(rows) });
      }
      database.close();
    }
    return found;
  });

const openImport = async (page: Page) => {
  await page.getByRole("button", { name: "Open settings" }).click();
  await page.getByRole("button", { name: "Copy notes from the old app" }).click();
  return page.getByRole("dialog", { name: "Copy your old notes" });
};

const unlock = async (dialog: Locator, password: string) => {
  const form = dialog.getByRole("form", { name: "Some notes on this device are locked" });
  await form.getByLabel("Password").fill(password);
  await form.getByRole("button", { name: "Unlock" }).click();
};

const EMAIL = "somebody@example.com";
const signIn = async (dialog: Locator) => {
  const form = dialog.getByRole("form", { name: "Did you sign in to the old app?" });
  await form.getByLabel("Email").fill(EMAIL);
  await form.getByLabel("Password").fill("old cloud password");
  await form.getByRole("button", { name: "Sign in" }).click();
};

/** Answers for the old server, and returns every request that could change something there. */
async function fakeServer(page: Page): Promise<string[]> {
  const { userId, notes, images, keyrings, files } = old.cloud;
  const tables: Record<string, typeof notes> = {
    notes,
    note_images: images,
    user_keyrings: keyrings,
  };
  const refused: string[] = [];
  await page.context().route("https://old-notes-test.supabase.co/**", (route) => {
    const request = route.request();
    const { pathname, search, searchParams } = new URL(request.url());
    if (`${request.method()} ${pathname}${search}` === "POST /auth/v1/token?grant_type=password") {
      const user = { id: userId, email: EMAIL, aud: "authenticated", created_at: "" };
      return route.fulfill({
        json: {
          access_token: "token",
          token_type: "bearer",
          expires_in: 3600,
          refresh_token: "refresh",
          user: { ...user, app_metadata: {}, user_metadata: {} },
        },
      });
    }
    if (request.method() !== "GET" || request.headers().authorization !== "Bearer token") {
      refused.push(`${request.method()} ${pathname}`);
      return route.abort();
    }
    const path = decodeURIComponent(pathname.replace("/storage/v1/object/note-images/", ""));
    if (files[path]) return route.fulfill({ body: Buffer.from(files[path], "base64") });
    const rows = tables[pathname.replace("/rest/v1/", "")];
    if (!rows) return route.fulfill({ status: 400, json: { message: "Object not found" } });
    const order = (searchParams.get("order") ?? "").replace(/\.asc$/, "");
    const last = searchParams.get(order)?.replace(/^gt\./, "") ?? "";
    return route.fulfill({ json: rows.filter((row) => String(row[order]) > last) });
  });
  return refused;
}

/** Opens the built app where the old one was used. `refused` is what its policy forbade. */
async function openBuilt(page: Page) {
  const refused: string[] = [];
  page.on("console", (message) => {
    if (/security policy/i.test(message.text())) refused.push(message.text());
  });
  const reply = await page.goto(`${BUILT}/?year=2026`);
  expect(reply?.headers()["content-security-policy"]).toContain("default-src 'self'");
  await installOldApp(page);
  await page.evaluate(() => localStorage.setItem("sb-old-auth-token", "the old app's session"));
  const before = await oldData(page);
  expect(JSON.stringify(before)).toContain("loose &amp; <b>bold</b> text");
  return { refused, before };
}

const expectOnce = async (page: Page, day: string, ...texts: string[]) => {
  await page.goto(`${BUILT}/?date=${day}`);
  for (const text of texts) await expect(page.getByText(text)).toHaveCount(1);
};

test("the built app copies the old app's notes within its security policy, and changes none of them", async ({
  page,
}) => {
  // Two whole imports, next to other tests.
  test.slow();
  const { refused, before } = await openBuilt(page);
  const dialog = await openImport(page);
  await expect(dialog).toContainText("notes cannot be read");
  await unlock(dialog, "not the password");
  await expect(dialog.getByRole("alert")).toHaveText(/does not open the notes/);
  await unlock(dialog, "old local password");
  await expect(dialog).toContainText(
    "Found on this device: 7 days with notes, 2 images, and 2 deleted notes.",
  );
  await expect(dialog).toContainText("1 note cannot be read.");
  // One account, and notes from before it: both are ticked.
  await expect(dialog.getByRole("checkbox", { checked: true })).toHaveCount(2);
  await dialog.getByRole("button", { name: "Copy notes" }).click();
  await expect(dialog).toContainText("7 days and 2 images copied and checked.");
  await expect(dialog.getByRole("listitem")).toHaveText([/March 5, 2026: not brought over/]);
  await expect(dialog).toContainText("The old notes are still in the old app");
  expect(await oldData(page)).toEqual(before);

  await expectOnce(page, "10-03-2026", "5 km", "loose & bold text");
  await openImport(page);
  await unlock(dialog, "old local password");
  await dialog.getByRole("button", { name: "Copy notes" }).click();
  await expect(dialog).toContainText("Nothing new was copied.");
  await expectOnce(page, "10-03-2026", "5 km", "loose & bold text");

  expect(await oldData(page)).toEqual(before);
  expect(refused).toEqual([]);
});

test("the built app copies notes that only the old account has, and only reads the old server", async ({
  page,
}) => {
  test.slow();
  const writes = await fakeServer(page);
  const { refused, before } = await openBuilt(page);
  const dialog = await openImport(page);
  await signIn(dialog);
  await expect(dialog).toContainText("Found on this device and in your old account:");
  await dialog.getByRole("button", { name: "Copy notes" }).click();
  await expect(dialog).toContainText("5 days and 3 images copied and checked.");
  await expect(dialog.getByRole("listitem").first()).toHaveText(/March 24, 2026.*Both are kept/);

  await expectOnce(page, "21-03-2026", "from the cloud");
  await openImport(page);
  await signIn(dialog);
  await expect(dialog).toContainText("Found on this device and in your old account:");
  await dialog.getByRole("button", { name: "Copy notes" }).click();
  await expect(dialog).toContainText("Nothing new was copied.");
  await expectOnce(page, "21-03-2026", "from the cloud");

  expect(await oldData(page)).toEqual(before);
  expect(writes).toEqual([]);
  expect(refused).toEqual([]);
});
