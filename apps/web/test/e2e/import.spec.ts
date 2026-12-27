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
};

// The browser has lost the key that opens notes without the old app's password.
old.databases.find(({ name }) => name === "dailynotes-vault")?.stores[0].rows.splice(0);

/** Leaves the old app's data in this browser, as if it had been used here. */
const useOldApp = (page: Page) =>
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

/** Names, versions and contents of the old databases, and the old settings. */
const oldData = (page: Page) =>
  page.evaluate(async (settings) => {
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
    const found: unknown[] = [settings.map((name) => [name, localStorage.getItem(name)])];
    const databases = await indexedDB.databases();
    databases.sort((a, b) => ((a.name ?? "") < (b.name ?? "") ? -1 : 1));
    for (const { name = "", version } of databases) {
      // The new app's own.
      if (name.startsWith("sealed-journal/")) continue;
      const database = await answer(indexedDB.open(name));
      for (const store of database.objectStoreNames) {
        const from = database.transaction(store).objectStore(store);
        const [keys, rows] = await Promise.all([answer(from.getAllKeys()), answer(from.getAll())]);
        found.push({ name, version, store, keys, rows: await show(rows) });
      }
      database.close();
    }
    return found;
  }, Object.keys(old.localStorage));

const openImport = async (page: Page) => {
  await page.getByRole("button", { name: "Open settings" }).click();
  await page.getByRole("button", { name: "Copy notes from the old app" }).click();
  return page.getByRole("dialog", { name: "Copy your old notes" });
};

const unlock = async (dialog: Locator, password: string) => {
  await dialog.getByLabel("Password").fill(password);
  await dialog.getByRole("button", { name: "Unlock" }).click();
};

test("the built app copies the old app's notes within its security policy, and changes none of them", async ({
  page,
}) => {
  // Two whole imports, next to other tests.
  test.slow();
  const refused: string[] = [];
  const elsewhere: string[] = [];
  page.on("console", (message) => {
    if (/security policy/i.test(message.text())) refused.push(message.text());
  });
  page.on("request", (request) => {
    if (!/^(?:blob|data):/.test(request.url()) && !request.url().startsWith(`${BUILT}/`)) {
      elsewhere.push(request.url());
    }
  });
  await page.goto(`${BUILT}/?year=2026`);
  await useOldApp(page);
  const before = await oldData(page);

  expect(JSON.stringify(before)).toContain("loose &amp; <b>bold</b> text");

  const dialog = await openImport(page);
  await expect(dialog).toContainText("notes cannot be read");
  await unlock(dialog, "not the password");
  await expect(dialog.getByRole("alert")).toHaveText(/does not open the notes/);
  await unlock(dialog, "old local password");
  await expect(dialog).toContainText(
    "Found on this device: 7 days with notes, 2 images, and 2 deleted notes.",
  );
  await expect(dialog).toContainText("1 note cannot be read.");
  // One account, and notes from before it: nobody has to choose.
  await expect(dialog.getByRole("checkbox", { checked: true })).toHaveCount(2);
  await dialog.getByRole("button", { name: "Copy notes" }).click();
  await expect(dialog).toContainText("7 days and 2 images copied and checked.");
  await expect(dialog.getByRole("listitem")).toHaveText([/March 5, 2026: not brought over/]);
  await expect(dialog).toContainText("The old notes are still in the old app");
  expect(await oldData(page)).toEqual(before);

  const expectOnce = async () => {
    await page.goto(`${BUILT}/?date=10-03-2026`);
    await expect(page.getByText("5 km")).toHaveCount(1);
    await expect(page.getByText("loose & bold text")).toHaveCount(1);
  };
  await expectOnce();
  await openImport(page);
  await unlock(dialog, "old local password");
  await dialog.getByRole("button", { name: "Copy notes" }).click();
  await expect(dialog).toContainText("Nothing new was copied.");
  await expectOnce();

  expect(await oldData(page)).toEqual(before);
  expect(refused).toEqual([]);
  expect(elsewhere).toEqual([]);
});
