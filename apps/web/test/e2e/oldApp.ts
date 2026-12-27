import { readFileSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";

/** What the old app itself wrote from invented notes. See `golden.md` beside it. */
export const old = JSON.parse(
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

/** Images of the old app are blobs. In Playwright, WebKit stores none, on any page. */
export const NO_BLOBS = "WebKit stores no blobs in Playwright";

/** Leaves the old app's data in this browser, as if it had been used here. */
export const installOldApp = (page: Page) =>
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

export const openImport = async (page: Page) => {
  await page.getByRole("button", { name: "Open settings" }).click();
  await page.getByRole("button", { name: "Copy notes from the old app" }).click();
  return page.getByRole("dialog", { name: "Copy your old notes" });
};

export const unlock = async (dialog: Locator, password: string) => {
  const form = dialog.getByRole("form", { name: "Some notes on this device are locked" });
  await form.getByLabel("Password").fill(password);
  await form.getByRole("button", { name: "Unlock" }).click();
};
