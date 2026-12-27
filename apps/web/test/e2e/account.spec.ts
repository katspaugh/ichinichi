import type { BrowserContext, Page } from "@playwright/test";
import { BUILT, composer, entries, expect, test as base, TODAY, YESTERDAY } from "./app";
import { Cloud, disguises } from "./cloud";

const EMAIL = "ann@example.org";
const PASSWORD = "sturdy walnut ferry 27";
const NEXT_PASSWORD = "quiet marble lantern 84";

/** `device` makes further browser profiles that use the same server. */
const test = base.extend<{ cloud: Cloud; device: () => Promise<Page> }>({
  // For every test, so that none of them asks a real server.
  cloud: [
    async ({ context }, provide) => {
      const cloud = new Cloud();
      await cloud.connect(context);
      await provide(cloud);
    },
    { auto: true },
  ],
  device: async ({ browser, cloud }, provide) => {
    const made: BrowserContext[] = [];
    await provide(async () => {
      const context = await browser.newContext();
      made.push(context);
      await cloud.connect(context);
      const page = await context.newPage();
      await page.clock.install({ time: new Date("2026-12-26T12:00:00+01:00") });
      await page.addInitScript(() => localStorage.setItem("dailynote_intro_seen_v1", "1"));
      return page;
    });
    await Promise.all(made.map((context) => context.close()));
  },
});
// Each password takes a second or more, on purpose.
test.setTimeout(45_000);
test.use({ actionTimeout: 15_000 });

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const indicator = (page: Page, label: string) => page.locator("header").getByRole("button", { name: label });
const synced = (page: Page) => expect(indicator(page, "Synced")).toBeVisible({ timeout: 20_000 });

async function openSignIn(page: Page) {
  await indicator(page, "Sign in").click();
}
async function signIn(page: Page, password = PASSWORD) {
  await openSignIn(page);
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("dialog", { name: "Account" }).getByRole("button", { name: "Sign in" }).first().click();
}
/** Creates an account and turns on sync. Returns the recovery key. */
async function signUp(page: Page) {
  await openSignIn(page);
  await button(page, "Sign up").click();
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password").fill(PASSWORD);
  await button(page, "Create account").click();
  const shown = page.getByTestId("recovery-key");
  await expect(shown).toBeVisible({ timeout: 20_000 });
  const key = (await shown.textContent()) ?? "";
  await expect(page.getByText("does not restore your notes")).toBeVisible();
  await button(page, "I have saved it").click();
  await page.getByLabel("Recovery key").fill(key);
  await button(page, "Turn on sync").click();
  await synced(page);
  return key;
}

test("signs up, syncs to a second device, and sends no secret, text or date", async ({
  page,
  cloud,
  device,
}) => {
  await page.goto(`${BUILT}/?date=${YESTERDAY}`);
  const text = "Zebras waltz über the piano";
  const editor = page.getByRole("textbox").first();
  await editor.click();
  await editor.pressSequentially(text);
  const recoveryKey = await signUp(page);

  const second = await device();
  await second.goto(`${BUILT}/?date=${TODAY}`);
  await composer(second).pressSequentially("Written on the second device");
  await signIn(second);
  await button(second, "Add them").click({ timeout: 20_000 });
  await synced(second);
  await expect(entries(second)).toHaveText("Written on the second device");
  await second.goto(`${BUILT}/?date=${YESTERDAY}`);
  await expect(second.getByText(text)).toBeVisible();

  // Change the password there as well.
  await button(second, "Open settings").click();
  await button(second, "Change password").click();
  await second.getByLabel("Current password").fill(PASSWORD);
  await second.getByLabel("New password").fill(NEXT_PASSWORD);
  await second.getByLabel("Confirm password").fill(NEXT_PASSWORD);
  await button(second, "Save password").click();
  await expect(second.getByText("Password updated")).toBeVisible({ timeout: 20_000 });

  // The search itself must work: it finds what is known to have been sent.
  const sent = (needle: string, ofPages = true) =>
    cloud.sent
      .filter(({ text: all, isPage }) =>
        (ofPages || !isPage) && disguises(needle).some((form) => all.toLowerCase().includes(form.toLowerCase())))
      .map(({ what }) => what);
  expect(sent(EMAIL)).not.toEqual([]);
  expect(cloud.sent.some(({ what }) => what === "WebSocket")).toBe(true);
  expect(cloud.sent.some(({ what }) => what.includes("push_journal_record"))).toBe(true);

  const secrets = [PASSWORD, NEXT_PASSWORD, recoveryKey, recoveryKey.replaceAll("-", ""), text, "Zebras", "Written on"];
  for (const secret of secrets) {
    expect(sent(secret)).toEqual([]);
    expect(cloud.logged.filter((line) => line.includes(secret))).toEqual([]);
  }
  // Loading a page sends its own address, which names the day. Nothing else may.
  for (const date of [YESTERDAY, "2026-12-25", "25.12.2026", "20261225", TODAY]) {
    expect(sent(date, false)).toEqual([]);
  }
  const kept = await second.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  for (const secret of secrets) expect(kept).not.toContain(secret);
});

test("a reload halfway sends nothing, and sync can still be set up", async ({ page, cloud }) => {
  await page.goto(`${BUILT}/?date=${TODAY}`);
  await composer(page).pressSequentially("Early words");
  await openSignIn(page);
  await button(page, "Sign up").click();
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password").fill(PASSWORD);
  await button(page, "Create account").click();
  await expect(page.getByTestId("recovery-key")).toBeVisible({ timeout: 20_000 });
  await page.reload();
  await indicator(page, "Finish setup").click();
  await expect(page.getByText("Enter your password")).toBeVisible();
  expect(cloud.users[0].journals).toEqual([]);
  expect(cloud.records.size).toBe(0);
  await page.getByLabel("Password").fill(PASSWORD);
  await button(page, "Continue").click();
  await expect(page.getByTestId("recovery-key")).toBeVisible({ timeout: 20_000 });
});

test("one tab syncs, and another takes over when it closes", async ({ page, context }) => {
  await page.goto(`${BUILT}/?date=${TODAY}`);
  await signUp(page);
  const other = await context.newPage();
  await other.clock.install({ time: new Date("2026-12-26T12:00:00+01:00") });
  await other.goto(`${BUILT}/?date=${TODAY}`);
  await expect(indicator(other, "Other tab")).toBeVisible();
  await page.close();
  await synced(other);
});

test("offline it says so, and catches up", async ({ page, cloud }) => {
  await page.goto(`${BUILT}/?date=${TODAY}`);
  await signUp(page);
  cloud.isOnline = false;
  await composer(page).pressSequentially("Offline words");
  await expect(indicator(page, "Offline")).toBeVisible({ timeout: 20_000 });
  cloud.isOnline = true;
  await indicator(page, "Offline").click();
  await synced(page);
  expect(cloud.records.size).toBe(1);
});

test("signing out puts the notes aside, and signing in brings them back", async ({ page, cloud }) => {
  await page.goto(`${BUILT}/?date=${TODAY}`);
  await composer(page).pressSequentially("Put aside");
  await signUp(page);
  cloud.isOnline = false;
  await composer(page).press("ControlOrMeta+End");
  await composer(page).pressSequentially(" and only here");
  await button(page, "Open settings").click();
  await button(page, "Sign out").click();
  await expect(page.getByText("1 note is not synced yet")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("dialog", { name: "Account" }).getByRole("button", { name: "Sign out" }).click();
  await expect(indicator(page, "Sign in")).toBeVisible();
  await expect(entries(page)).toHaveCount(0);
  cloud.isOnline = true;
  await signIn(page);
  await synced(page);
  await expect(entries(page)).toHaveText("Put aside and only here");
});

test("a reset link asks for a new password, then for the recovery key", async ({ page, cloud, device }) => {
  await page.goto(`${BUILT}/?date=${TODAY}`);
  await composer(page).pressSequentially("Worth keeping");
  const recoveryKey = await signUp(page);
  const second = await device();
  const token = cloud.tokenFor(cloud.users[0]);
  await second.goto(
    `${BUILT}/#access_token=${token}&refresh_token=refresh-${cloud.users[0].id}&type=recovery`,
  );
  await expect(second.getByText("Set new password")).toBeVisible();
  await expect(second.getByText("does not restore your notes")).toBeVisible();
  expect(second.url()).not.toContain("access_token");
  await second.getByLabel("New password").fill(NEXT_PASSWORD);
  await second.getByLabel("Confirm password").fill(NEXT_PASSWORD);
  await button(second, "Save password").click();
  await second.getByLabel("Recovery key").fill(recoveryKey.toLowerCase(), { timeout: 20_000 });
  await button(second, "Unlock").click();
  await synced(second);
  await second.goto(`${BUILT}/?date=${TODAY}`);
  await expect(second.getByText("Worth keeping")).toBeVisible();
});

test("the form says what is wrong, and sends nothing that is no address", async ({ page, cloud }) => {
  await page.goto(`${BUILT}/?date=${TODAY}`);
  await openSignIn(page);
  const dialog = page.getByRole("dialog", { name: "Account" });
  await expect(dialog.getByRole("heading", { name: "Sign in to Ichinichi" })).toBeVisible();
  await button(page, "Sign up").click();
  await expect(dialog.getByRole("heading", { name: "Create an account" })).toBeVisible();
  await button(page, "Sign in").last().click();

  const submit = dialog.getByRole("button", { name: "Sign in", exact: true }).first();
  await page.getByLabel("Email").fill("no address");
  await page.getByLabel("Password").fill(PASSWORD);
  await submit.click();
  await expect(page.getByLabel("Email")).toBeFocused();
  expect(cloud.sent.filter(({ what }) => what.includes("/auth/"))).toEqual([]);

  await page.getByLabel("Email").fill(EMAIL);
  await submit.click();
  await expect(dialog.getByRole("alert")).toHaveText(/password/i, { timeout: 20_000 });
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(indicator(page, "Sign in")).toBeVisible();
});
