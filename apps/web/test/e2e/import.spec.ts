import type { Locator, Page } from "@playwright/test";
import { BUILT, expect, test } from "./app";
import { Cloud } from "./cloud";
import { installOldApp, NO_BLOBS, old, openImport, unlock } from "./oldApp";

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

const EMAIL = "somebody@example.com";
const signIn = async (dialog: Locator) => {
  const form = dialog.getByRole("form", { name: "Did you have an account before December 27, 2026?" });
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

test.describe("with images that the old app left in the browser", () => {
  test.skip(({ browserName }) => browserName === "webkit", NO_BLOBS);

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
    await expect(dialog).toContainText("The earlier notes are still where they were");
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
    await expect(dialog).toContainText("Found on this device and in your earlier account:");
    await dialog.getByRole("button", { name: "Copy notes" }).click();
    await expect(dialog).toContainText("5 days and 3 images copied and checked.");
    await expect(dialog.getByRole("listitem").first()).toHaveText(/March 24, 2026.*Both are kept/);

    await expectOnce(page, "21-03-2026", "from the cloud");
    await openImport(page);
    await signIn(dialog);
    await expect(dialog).toContainText("Found on this device and in your earlier account:");
    await dialog.getByRole("button", { name: "Copy notes" }).click();
    await expect(dialog).toContainText("Nothing new was copied.");
    await expectOnce(page, "21-03-2026", "from the cloud");

    expect(await oldData(page)).toEqual(before);
    expect(writes).toEqual([]);
    expect(refused).toEqual([]);
  });
});

test.describe("where the old app had an account", () => {
  test.use({ offersOldNotes: true });

  test("an old account moves by signing in as before, and its notes come along", async ({ page }) => {
    test.slow();
    const oldPassword = "old cloud password";
    const newPassword = "sturdy walnut ferry 27";
    const day = "21-03-2026";
    const cloud = new Cloud();
    await cloud.connect(page.context());
    for (const secret of [newPassword, "from the cloud", day, "2026-03-21"]) {
      cloud.secrets.add(secret);
    }
    const writes = await fakeServer(page);
    // The page is loaded only once: in WebKit, a request that a second load cuts off is an error.
    await page.addInitScript(() => localStorage.setItem("dailynote_has_logged_in_v1", "1"));
    await page.goto(`${BUILT}/?year=2026`);
    await page
      .getByRole("dialog", { name: "Welcome back" })
      .getByRole("button", { name: "Sign in" })
      .click();

    const dialog = page.getByRole("dialog", { name: "Account" });
    await dialog.getByLabel("Email").fill(EMAIL);
    await dialog.getByLabel("Password").fill(oldPassword);
    await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(dialog.getByRole("heading", { name: "Welcome back" })).toBeVisible({
      timeout: 20_000,
    });
    await dialog.getByLabel("New password").fill(oldPassword);
    await dialog.getByLabel("Confirm password").fill(oldPassword);
    await dialog.getByRole("button", { name: "Continue" }).click();
    await expect(dialog.getByRole("alert")).toHaveText("The previous server has seen this password. Choose another one.");
    expect(cloud.users).toHaveLength(0);
    await dialog.getByLabel("New password").fill(newPassword);
    await dialog.getByLabel("Confirm password").fill(newPassword);
    await dialog.getByRole("button", { name: "Continue" }).click();
    const shown = page.getByTestId("recovery-key");
    await expect(shown).toBeVisible({ timeout: 20_000 });
    const key = (await shown.textContent()) ?? "";
    await dialog.getByRole("button", { name: "I have saved it" }).click();
    await dialog.getByLabel("Recovery key").fill(key);
    await dialog.getByRole("button", { name: "Turn on sync" }).click();

    // Nothing else to press.
    const result = page.getByRole("dialog", { name: "Copy your earlier notes" });
    await expect(result).toContainText("copied and checked.", { timeout: 20_000 });
    await expect(result.getByRole("listitem").first()).toBeVisible();
    await result.getByRole("button", { name: "Done" }).click();
    await expect(page.locator("header").getByRole("button", { name: "Synced" })).toBeVisible({
      timeout: 20_000,
    });
    expect(cloud.records.size).toBeGreaterThan(1);
    await page.getByRole("button", { name: "Saturday, March 21, 2026" }).click();
    await expect(page.getByText("from the cloud")).toHaveCount(1);
    await expect(page.getByRole("dialog")).toHaveCount(0);

    expect(writes).toEqual([]);
    // The old server has always known this password. Nobody else gets to see it.
    expect(cloud.sentWith(oldPassword)).toEqual([
      "POST https://old-notes-test.supabase.co/auth/v1/token?grant_type=password",
    ]);
    // Its own files are named by their day. Reading them is all that may tell it one.
    const files = "https://old-notes-test.supabase.co/storage/v1/object/note-images/";
    const isItsOwnDay = (leak: string) => leak.startsWith(`${day} in GET ${files}`);
    expect(cloud.leaks().filter((leak) => !isItsOwnDay(leak))).toEqual([]);
  });
});
