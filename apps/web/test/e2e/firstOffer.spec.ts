import type { Page } from "@playwright/test";
import { BUILT, expect, NO_SERVER, test } from "./app";
import { Cloud } from "./cloud";

const OLD_SERVER = "https://old-notes-test.supabase.co";
const HAS_SIGNED_IN = "dailynote_has_logged_in_v1";
const NOTES = "rxdb-dexie-ichinichi-local--1--notes";

/** Two notes as the old app keeps them. Without images, which WebKit cannot store in Playwright. */
const leaveOldNotes = (page: Page) =>
  page.evaluate(async (name) => {
    const request = indexedDB.open(name, 10);
    request.onupgradeneeded = () => {
      const docs = request.result.createObjectStore("docs", { keyPath: "date" });
      for (const [date, text] of [
        ["10-03-2026", "Walked to the lighthouse"],
        ["11-03-2026", "Baked rye bread"],
      ]) {
        const updatedAt = "2026-03-11T10:00:00.000Z";
        docs.put({ date, content: `<p>${text}</p>`, updatedAt, isDeleted: false });
      }
    };
    await new Promise((resolve, reject) => {
      request.onsuccess = resolve;
      request.onerror = reject;
    });
    request.result.close();
    localStorage.setItem("dailynote_vault_meta_v1", "of the old app");
  }, NOTES);

/** The old notes with the version of their database, the other old databases, and old settings. */
const oldData = (page: Page) =>
  page.evaluate(async (name) => {
    const request = indexedDB.open(name);
    await new Promise((resolve) => (request.onsuccess = resolve));
    const { version, objectStoreNames } = request.result;
    const all = request.result.transaction("docs").objectStore("docs").getAll();
    await new Promise((resolve) => (all.onsuccess = resolve));
    request.result.close();
    const names = (await indexedDB.databases()).map((one) => one.name ?? "");
    return {
      version,
      stores: [...objectStoreNames],
      rows: all.result as unknown[],
      databases: names.filter((one) => /^(rxdb-|dailynote)/.test(one)).sort(),
      settings: Object.entries(localStorage)
        .filter(([key]) => key.startsWith("dailynote_"))
        .sort(),
    };
  }, NOTES);

const offer = (page: Page) => page.getByRole("dialog", { name: "Copy your earlier notes" });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const inHeader = (page: Page, name: string) =>
  page.locator("header").getByRole("button", { name, exact: true });
/**
 * The app is on screen, and has had the time to offer something. Only for where it does not even
 * look for old notes, so that there is nothing to wait for. Otherwise see `watchSearch`.
 */
const settle = async (page: Page) => {
  await expect(button(page, "Open settings")).toBeVisible();
  await page.waitForTimeout(1500);
};

/**
 * Follows how the app looks for old notes, from before the page loads. `answered` waits until
 * the browser has listed the databases, and `read` until the old one was opened and closed.
 * With `isHeld`, the list does not come before `release`.
 */
async function watchSearch(page: Page, isHeld = false) {
  await page.addInitScript(
    ({ name, isHeld }) => {
      const seen = { asked: 0, answered: 0, read: 0, release: () => {} };
      Object.assign(window, { search: seen });
      const held = new Promise<void>((resolve) => (seen.release = resolve));
      const list = indexedDB.databases.bind(indexedDB);
      indexedDB.databases = async () => {
        seen.asked++;
        if (isHeld) await held;
        const found = await list();
        seen.answered++;
        return found;
      };
      const close = IDBDatabase.prototype.close;
      IDBDatabase.prototype.close = function () {
        if (this.name === name) seen.read++;
        return close.call(this);
      };
    },
    { name: NOTES, isHeld },
  );
  type Seen = { asked: number; answered: number; read: number; release: () => void };
  const count = (what: "asked" | "answered" | "read") =>
    page.evaluate((key) => (window as unknown as { search: Seen }).search[key], what);
  const until = (what: "asked" | "answered" | "read") => () =>
    expect.poll(() => count(what)).toBeGreaterThan(0);
  return {
    count,
    asked: until("asked"),
    answered: until("answered"),
    read: until("read"),
    release: () => page.evaluate(() => (window as unknown as { search: Seen }).search.release()),
  };
}

/** Whether the page has loaded the code that reads old notes. */
function watchReader(page: Page): () => Promise<boolean> {
  const scripts = new Set<string>();
  page.on("request", (request) => {
    if (/\/assets\/.*\.js$/.test(request.url())) scripts.add(request.url());
  });
  return async () => {
    const texts = [...scripts].map(async (url) => (await page.request.get(url)).text());
    return (await Promise.all(texts)).some((text) => text.includes("to the old app's server"));
  };
}

test.use({ offersOldNotes: true });
// These tests load the page again at once. WebKit calls a forecast that this cuts off an error.
test.beforeEach(({ page }) =>
  page.addInitScript(() => localStorage.setItem("dailynote_show_weather_v1", "false")),
);

// Any request that no test answers for fails the test. So none may go to the old server.

test("offers the old notes at the first start, copies them, and leaves them as they were", async ({
  page,
}) => {
  const hasReader = watchReader(page);
  await page.goto(`${BUILT}/?year=2026`);
  await leaveOldNotes(page);
  const before = await oldData(page);
  expect(before.rows).toHaveLength(2);
  await page.reload();
  await expect(offer(page)).toContainText("Ichinichi has been rebuilt.");
  await expect(offer(page)).toContainText("Found on this device: 2 days with notes.");
  await expect(offer(page)).toContainText("stays in the settings");
  expect(await hasReader()).toBe(true);
  await offer(page).getByRole("button", { name: "Copy notes" }).click();
  await expect(offer(page)).toContainText("2 days and 0 images copied and checked.");
  expect(await oldData(page)).toEqual(before);

  // It is not offered again, although nobody pressed "Done".
  await page.goto(`${BUILT}/?date=10-03-2026`);
  await page.reload();
  await expect(page.getByText("Walked to the lighthouse")).toHaveCount(1);
  await settle(page);
  await expect(offer(page)).toHaveCount(0);
  expect(await oldData(page)).toEqual(before);

  // Nor is it in the settings, and no empty place is left there.
  await button(page, "Open settings").click();
  await expect(page.getByText("Export").first()).toBeVisible();
  await page.waitForTimeout(500);
  await expect(button(page, "Copy earlier notes")).toHaveCount(0);
  const lines = await page.getByRole("dialog", { name: "Settings" }).evaluate((settings) => {
    const shown = [...settings.querySelectorAll("*")].filter((one) => one.getClientRects().length > 0);
    const isLine = (one?: Element | null) => /separator/.test(one?.className.toString() ?? "");
    return shown.filter((one) => isLine(one) && isLine(one.previousElementSibling)).length;
  });
  expect(lines).toBe(0);
});

test("begins at the top in a window that is too small for all of it", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 400 });
  await page.goto(`${BUILT}/?year=2026`);
  await leaveOldNotes(page);
  await page.reload();
  await expect(offer(page)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Copy your earlier notes" })).toBeInViewport();
  await offer(page).getByRole("button", { name: "Copy notes" }).click();
  await expect(offer(page)).toContainText("copied and checked");
});

test.describe("to somebody who has not seen the introduction", () => {
  test.use({ introduces: true });

  test("introduces the app first, and then offers the old notes", async ({ page }) => {
    const welcome = page.getByRole("dialog", { name: "Welcome to Ichinichi" });
    await page.goto(`${BUILT}/`);
    await expect(welcome).toBeVisible();
    await leaveOldNotes(page);
    const search = await watchSearch(page);
    // Or else the year is in the address, and nobody needs an introduction.
    await page.evaluate(() => history.replaceState(null, "", "/"));
    await page.reload();
    await expect(welcome).toBeVisible();
    await search.read();
    await page.waitForTimeout(500);
    await expect(offer(page)).toHaveCount(0);
    await button(page, "Get started").click();
    await expect(offer(page)).toBeVisible();
    await expect(welcome).toHaveCount(0);
  });
});

test("can be used while the browser has not yet said what is stored", async ({ page }) => {
  await page.goto(`${BUILT}/?year=2026`);
  await leaveOldNotes(page);
  const search = await watchSearch(page, true);
  await page.reload();
  await search.asked();
  await inHeader(page, "Search notes").click();
  await expect(page.getByRole("dialog", { name: "Search" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(offer(page)).toHaveCount(0);
  expect(await search.count("answered")).toBe(0);
  await search.release();
  await expect(offer(page)).toBeVisible();
});

test("does not come back after Not now, and the import stays in the settings", async ({ page }) => {
  await page.goto(`${BUILT}/?year=2026`);
  await leaveOldNotes(page);
  const before = await oldData(page);
  await page.reload();
  // Closed by a slip, it comes back.
  await expect(offer(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(offer(page)).toHaveCount(0);
  await page.reload();
  await offer(page).getByRole("button", { name: "Not now" }).click();
  await expect(offer(page)).toHaveCount(0);
  await page.reload();
  await settle(page);
  await expect(offer(page)).toHaveCount(0);

  await button(page, "Open settings").click();
  await button(page, "Copy earlier notes").click();
  await expect(offer(page)).toContainText("Found on this device: 2 days with notes.");
  expect(await oldData(page)).toEqual(before);
});

test("offers nothing to somebody new, and does not load the code for it", async ({ page }) => {
  const hasReader = watchReader(page);
  const search = await watchSearch(page);
  await page.goto(`${BUILT}/`);
  await search.answered();
  await page.waitForTimeout(500);
  await expect(offer(page)).toHaveCount(0);
  // Now there are databases, but only those of this app.
  await page.reload();
  await search.answered();
  await page.waitForTimeout(500);
  await expect(offer(page)).toHaveCount(0);
  expect(await hasReader()).toBe(false);
});

/** Answers for the old server as if it knew nobody, and returns what it was asked. */
async function refuseOldSignIns(page: Page): Promise<string[]> {
  const asked: string[] = [];
  await page.context().route(`${OLD_SERVER}/**`, (route) => {
    asked.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
    return route.fulfill({ status: 400, json: { error_code: "invalid_credentials", msg: "no" } });
  });
  return asked;
}
const accountDialog = (page: Page) => page.getByRole("dialog", { name: "Account" });
async function signIn(page: Page, password: string) {
  const dialog = accountDialog(page);
  await dialog.getByLabel("Email").fill("somebody@example.com");
  await dialog.getByLabel("Password").fill(password);
  await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
}

test("leads to the sign-in where somebody had an account, and asks the old server only then", async ({
  page,
}) => {
  test.slow();
  await new Cloud().connect(page.context());
  const asked = await refuseOldSignIns(page);
  await page.goto(`${BUILT}/?year=2026`);
  await page.evaluate((flag) => localStorage.setItem(flag, "1"), HAS_SIGNED_IN);
  await page.reload();
  const welcome = page.getByRole("dialog", { name: "Welcome back" });
  await expect(welcome).toContainText("Sign in with the email and password you already use");
  await page.waitForTimeout(500);
  expect(asked).toEqual([]);
  await welcome.getByRole("button", { name: "Sign in" }).click();
  await signIn(page, "not the password");
  await expect(accountDialog(page).getByRole("alert")).toHaveText(
    "Invalid email or password. No account from before December 27, 2026 has them either.",
    { timeout: 20_000 },
  );
  expect(asked).toEqual(["POST /auth/v1/token"]);
});

test("a build that does not know the old server does not offer to sign in there", async ({ page }) => {
  await page.goto(`${NO_SERVER}/?year=2026`);
  await page.evaluate((flag) => localStorage.setItem(flag, "1"), HAS_SIGNED_IN);
  await page.reload();
  await expect(offer(page)).toContainText("cannot reach the previous server");
  await expect(offer(page).getByLabel("Email")).toHaveCount(0);
  await offer(page).getByRole("button", { name: "OK" }).click();
  await expect(offer(page)).toHaveCount(0);
  await page.reload();
  await settle(page);
  await expect(offer(page)).toHaveCount(0);
});

test("sends the password to the old server only when told to, where the old app had no account", async ({
  page,
}) => {
  test.slow();
  const cloud = new Cloud();
  await cloud.connect(page.context());
  const asked = await refuseOldSignIns(page);
  const password = "my old password";
  await page.goto(`${BUILT}/?year=2026`);
  await inHeader(page, "Sign in").click();
  await signIn(page, password);
  const dialog = accountDialog(page);
  await expect(dialog.getByRole("alert")).toContainText("No account here has this email", {
    timeout: 20_000,
  });
  expect(cloud.sentWith(password)).toEqual([]);
  expect(asked).toEqual([]);

  await dialog.getByRole("button", { name: "Yes, bring my notes" }).click();
  await expect(dialog.getByRole("alert")).toContainText("No account from before December 27, 2026 has them");
  expect(asked).toEqual(["POST /auth/v1/token"]);
  expect(cloud.sentWith(password)).toEqual([`POST ${OLD_SERVER}/auth/v1/token?grant_type=password`]);

  await dialog.getByRole("button", { name: "Forgot password?" }).click();
  await expect(dialog).toContainText("No link comes for an account from before December 27, 2026");
  await dialog.getByRole("button", { name: "Create a new account" }).click();
  await expect(button(page, "Create account")).toBeVisible();
  await expect(dialog).toContainText("with the same email and password instead");
});

test("does not take an account of this app for one of the old app", async ({ page }) => {
  test.slow();
  await new Cloud().connect(page.context());
  const search = await watchSearch(page);
  await page.goto(`${BUILT}/?year=2026`);
  await search.answered();
  await inHeader(page, "Sign in").click();
  await button(page, "Sign up").click();
  await expect(button(page, "Create account")).toBeVisible();
  await page.getByLabel("Email").fill("somebody@example.com");
  await page.getByLabel("Password").fill("sturdy walnut ferry 27");
  await button(page, "Create account").click();
  const key = page.getByTestId("recovery-key");
  await expect(key).toBeVisible({ timeout: 20_000 });
  const typed = (await key.textContent()) ?? "";
  await button(page, "I have saved it").click();
  await page.getByLabel("Recovery key").fill(typed);
  await button(page, "Turn on sync").click();
  await expect(inHeader(page, "Synced")).toBeVisible({ timeout: 20_000 });
  await page.reload();
  await search.answered();
  await expect(inHeader(page, "Synced")).toBeVisible({ timeout: 20_000 });
  await expect(offer(page)).toHaveCount(0);
  expect(await page.evaluate((flag) => localStorage.getItem(flag), HAS_SIGNED_IN)).toBeNull();
});
