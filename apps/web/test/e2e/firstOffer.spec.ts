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

const offer = (page: Page) => page.getByRole("dialog", { name: "Copy your old notes" });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
/** The app is on screen, and has had the time to offer something. */
const settle = async (page: Page) => {
  await expect(button(page, "Open settings")).toBeVisible();
  await page.waitForTimeout(1500);
};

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
  await page.goto(`${BUILT}/#year=2026`);
  await leaveOldNotes(page);
  const before = await oldData(page);
  expect(before.rows).toHaveLength(2);
  await page.reload();
  await expect(offer(page)).toContainText("This is the new Ichinichi.");
  await expect(offer(page)).toContainText("Found on this device: 2 days with notes.");
  await expect(offer(page)).toContainText("stays in the settings");
  expect(await hasReader()).toBe(true);
  await offer(page).getByRole("button", { name: "Copy notes" }).click();
  await expect(offer(page)).toContainText("2 days and 0 images copied and checked.");
  expect(await oldData(page)).toEqual(before);

  // It is not offered again, although nobody pressed "Done".
  await page.goto(`${BUILT}/#date=10-03-2026`);
  await page.reload();
  await expect(page.getByText("Walked to the lighthouse")).toHaveCount(1);
  await settle(page);
  await expect(offer(page)).toHaveCount(0);
  expect(await oldData(page)).toEqual(before);
});

test("begins at the top in a window that is too small for all of it", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 400 });
  await page.goto(`${BUILT}/#year=2026`);
  await leaveOldNotes(page);
  await page.reload();
  await expect(offer(page)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Copy your old notes" })).toBeInViewport();
  await offer(page).getByRole("button", { name: "Copy notes" }).click();
  await expect(offer(page)).toContainText("copied and checked");
});

test("introduces the app first, and then offers the old notes", async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("introduce") !== "yes") return;
    sessionStorage.removeItem("introduce");
    localStorage.removeItem("dailynote_intro_seen_v1");
  });
  await page.goto(`${BUILT}/`);
  await leaveOldNotes(page);
  await page.evaluate(() => {
    sessionStorage.setItem("introduce", "yes");
    // Or else the year is in the address, and nobody needs an introduction.
    history.replaceState(null, "", "/");
  });
  await page.reload();
  await expect(page.getByRole("dialog", { name: "Welcome to Ichinichi" })).toBeVisible();
  await settle(page);
  await expect(offer(page)).toHaveCount(0);
  await button(page, "Get started").click();
  await expect(offer(page)).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Welcome to Ichinichi" })).toHaveCount(0);
});

test("does not come back after Not now, and the import stays in the settings", async ({ page }) => {
  await page.goto(`${BUILT}/#year=2026`);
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
  await button(page, "Copy notes from the old app").click();
  await expect(offer(page)).toContainText("Found on this device: 2 days with notes.");
  expect(await oldData(page)).toEqual(before);
});

test("offers nothing to somebody new, and does not load the code for it", async ({ page }) => {
  const hasReader = watchReader(page);
  await page.goto(`${BUILT}/`);
  await settle(page);
  // Now there are databases, but only those of this app.
  await page.reload();
  await settle(page);
  await expect(offer(page)).toHaveCount(0);
  expect(await hasReader()).toBe(false);
});

test("leads to the old account if its notes are not on this device, and signs in only when asked", async ({
  page,
}) => {
  const asked: string[] = [];
  await page.context().route(`${OLD_SERVER}/**`, (route) => {
    asked.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
    return route.fulfill({ status: 400, json: { error_code: "invalid_credentials", msg: "no" } });
  });
  await page.goto(`${BUILT}/#year=2026`);
  await page.evaluate((flag) => localStorage.setItem(flag, "1"), HAS_SIGNED_IN);
  await page.reload();
  await expect(offer(page)).toContainText("An account of the old app was used in this browser.");
  await expect(offer(page)).toContainText("stays in the settings");
  await page.waitForTimeout(500);
  expect(asked).toEqual([]);
  const form = offer(page).getByRole("form", { name: "Did you sign in to the old app?" });
  await form.getByLabel("Email").fill("somebody@example.com");
  await form.getByLabel("Password").fill("not the password");
  await form.getByRole("button", { name: "Sign in" }).click();
  await expect(offer(page).getByRole("alert")).toHaveText("The email or the password is wrong.");
  expect(asked).toEqual(["POST /auth/v1/token"]);
});

test("a build that does not know the old server does not offer to sign in there", async ({ page }) => {
  await page.goto(`${NO_SERVER}/#year=2026`);
  await page.evaluate((flag) => localStorage.setItem(flag, "1"), HAS_SIGNED_IN);
  await page.reload();
  await expect(offer(page)).toContainText("cannot reach the server of the old app");
  await expect(offer(page).getByLabel("Email")).toHaveCount(0);
  await offer(page).getByRole("button", { name: "OK" }).click();
  await expect(offer(page)).toHaveCount(0);
  await page.reload();
  await settle(page);
  await expect(offer(page)).toHaveCount(0);
});

test("tells who tries the old password that old accounts do not work here, and sends it nowhere", async ({
  page,
}) => {
  test.slow();
  const cloud = new Cloud();
  await cloud.connect(page.context());
  const password = "my old password";
  await page.goto(`${BUILT}/#year=2026`);
  await page.locator("header").getByRole("button", { name: "Sign in", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Account" });
  await dialog.getByLabel("Email").fill("somebody@example.com");
  await dialog.getByLabel("Password").fill(password);
  await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Invalid email or password.", {
    timeout: 20_000,
  });
  await expect(dialog).toContainText("Accounts of the old app do not work here.");
  expect(cloud.sentWith(password)).toEqual([]);
  expect(cloud.sent.filter(({ what }) => what.includes(OLD_SERVER))).toEqual([]);

  await dialog.getByRole("button", { name: "Forgot password?" }).click();
  await expect(dialog).toContainText("An account of the old app gets no link");
  await dialog.getByRole("button", { name: "Create an account" }).click();
  await expect(button(page, "Create account")).toBeVisible();
  await expect(dialog).toContainText("Then copy your notes");
});
