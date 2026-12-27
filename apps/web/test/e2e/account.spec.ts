import type { BrowserContext, Locator, Page } from "@playwright/test";
import { BUILT, composer, entries, expect, stayLocal, test as base, TODAY, YESTERDAY } from "./app";
import { Cloud } from "./cloud";
import { installOldApp, NO_BLOBS, openImport, unlock } from "./oldApp";

const EMAIL = "ann@example.org";
const PASSWORD = "sturdy walnut ferry 27";
const NEXT_PASSWORD = "quiet marble lantern 84";

/** `device` makes further browser profiles that use the same server. */
const test = base.extend<{ cloud: Cloud; device: () => Promise<Page> }>({
  // For every test, so that none of them asks a real server, and all are searched for leaks.
  cloud: [
    // After the page, whose own rule refuses all requests that nothing else answers.
    async ({ page }, provide) => {
      const context = page.context();
      const cloud = new Cloud();
      await cloud.connect(context);
      const dates = [YESTERDAY, "2026-12-25", "20261225", TODAY, "2026-12-26", "20261226"];
      for (const secret of [PASSWORD, NEXT_PASSWORD, ...dates]) cloud.secrets.add(secret);
      await provide(cloud);
      expect(cloud.leaks()).toEqual([]);
    },
    { auto: true },
  ],
  device: async ({ browser, cloud }, provide) => {
    const made: BrowserContext[] = [];
    const escaped: string[] = [];
    await provide(async () => {
      const context = await browser.newContext();
      made.push(context);
      await stayLocal(context, (address) => escaped.push(address));
      await cloud.connect(context);
      const page = await context.newPage();
      await page.clock.install({ time: new Date("2026-12-26T12:00:00+01:00") });
      await page.addInitScript(() => localStorage.setItem("dailynote_intro_seen_v1", "1"));
      return page;
    });
    await Promise.all(made.map((context) => context.close()));
    expect(escaped).toEqual([]);
  },
});
// Each password takes a second or more, on purpose.
test.slow();
test.use({ actionTimeout: 15_000 });

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const indicator = (page: Page, label: string) => page.locator("header").getByRole("button", { name: label, exact: true });
const synced = (page: Page) => expect(indicator(page, "Synced")).toBeVisible({ timeout: 20_000 });

async function openSignIn(page: Page) {
  await indicator(page, "Sign in").click();
}
async function openSignUp(page: Page) {
  await openSignIn(page);
  await button(page, "Sign up").click();
  // The form is a new one, and forgets what was typed into the other.
  await expect(button(page, "Create account")).toBeVisible();
}
async function signIn(page: Page, password = PASSWORD) {
  await openSignIn(page);
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("dialog", { name: "Account" }).getByRole("button", { name: "Sign in" }).first().click();
}
/** Writes invented words, which must then not leave the device. */
async function write(page: Page, cloud: Cloud, text: string) {
  cloud.secrets.add(text.trim());
  await composer(page).pressSequentially(text);
}
/** Creates an account and turns on sync. Returns the recovery key. */
async function signUp(page: Page, cloud: Cloud) {
  await openSignUp(page);
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password").fill(PASSWORD);
  await button(page, "Create account").click();
  const shown = page.getByTestId("recovery-key");
  await expect(shown).toBeVisible({ timeout: 20_000 });
  const key = (await shown.textContent()) ?? "";
  expect(key.length).toBeGreaterThan(20);
  for (const form of [key, key.replaceAll("-", "")]) cloud.secrets.add(form);
  await expect(page.getByText("does not restore your notes")).toBeVisible();
  await button(page, "I have saved it").click();
  await page.getByLabel("Recovery key").fill(key);
  await button(page, "Turn on sync").click();
  await synced(page);
  return key;
}

/** Files that load only where a password is chosen. See `isOnlineOnly` in vite.config.ts. */
const wordLists = ({ sent }: Cloud) =>
  sent.map(({ what }) => what).filter((what) => what.includes("/assets/online-"));

test("signs up, syncs to a second device, and sends no secret, text or date", async ({
  page,
  cloud,
  device,
}) => {
  await page.goto(`${BUILT}/?date=${YESTERDAY}`);
  const text = "Zebras waltz über the piano";
  const editor = page.getByRole("textbox").first();
  await editor.click();
  for (const words of [text, "Zebras"]) cloud.secrets.add(words);
  await editor.pressSequentially(text);
  const recoveryKey = await signUp(page, cloud);

  const second = await device();
  await second.goto(`${BUILT}/?date=${TODAY}`);
  await write(second, cloud, "Written on the second device");
  await signIn(second);
  await button(second, "Add them").click({ timeout: 20_000 });
  await synced(second);
  await expect(entries(second)).toHaveText("Written on the second device");
  await second.goto(`${BUILT}/?date=${YESTERDAY}`);
  await expect(second.getByText(text)).toBeVisible();

  // The name of a habit says as much as a note does.
  const habit = "zitherplaying";
  cloud.secrets.add(habit);
  await second.goto(`${BUILT}/?date=${TODAY}`);
  await composer(second).focus();
  // As the editor writes a section, which cannot be typed yet.
  await second.evaluate(
    (name) => document.execCommand("insertHTML", false, `<div data-section-type="${name}">+${name}</div>`),
    habit,
  );
  await synced(second);
  await button(second, "Open settings").click();
  await second.getByRole("switch", { name: `Track ${habit} as a habit` }).click();
  const store = () => second.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  await expect.poll(store).toContain("ichinichi_sealed_v1:");
  await second.keyboard.press("Escape");

  // Change the password there as well.
  await button(second, "Open settings").click();
  await button(second, "Change password").click();
  // Little text must not make it narrower than a phone.
  const dialog = second.getByRole("dialog", { name: "Account" });
  for (const width of [390, 540, 700]) {
    await second.setViewportSize({ width, height: 760 });
    if (width === 390) await expect.poll(async () => (await dialog.boundingBox())?.width).toBe(width);
    await expect(button(second, "Save password")).toBeInViewport({ ratio: 1 });
  }
  await second.setViewportSize({ width: 1280, height: 720 });
  await second.getByLabel("Current password").fill(PASSWORD);
  await second.getByLabel("New password").fill(NEXT_PASSWORD);
  await second.getByLabel("Confirm password").fill(NEXT_PASSWORD);
  await button(second, "Save password").click();
  await expect(second.getByText("Password updated")).toBeVisible({ timeout: 20_000 });

  // The search itself must work: it finds what is known to have been sent.
  expect(cloud.sentWith(EMAIL)).not.toEqual([]);
  expect(cloud.sent.some(({ what }) => what === "WebSocket")).toBe(true);
  expect(cloud.sent.some(({ what }) => what.includes("push_journal_record"))).toBe(true);
  const kept = await store();
  for (const secret of [PASSWORD, NEXT_PASSWORD, recoveryKey, text, habit]) {
    expect(kept).not.toContain(secret);
  }
});

test("notes from the old app go into the journal of the account", async ({
  page,
  cloud,
  device,
  browserName,
}) => {
  test.skip(browserName === "webkit", NO_BLOBS);
  test.slow();
  await page.goto(`${BUILT}/?date=${TODAY}`);
  await write(page, cloud, "On the first device");
  await signUp(page, cloud);

  // This device began with a journal of its own, and now shows the one of the account.
  const second = await device();
  await second.goto(`${BUILT}/?date=${TODAY}`);
  await signIn(second);
  await expect(second.getByText("On the first device")).toBeVisible({ timeout: 20_000 });
  await synced(second);
  await installOldApp(second);
  for (const secret of ["old local password", "bold</b>", "10-03-2026", "2026-03-10"]) {
    cloud.secrets.add(secret);
  }
  const dialog = await openImport(second);
  await unlock(dialog, "old local password");
  await dialog.getByRole("button", { name: "Copy notes" }).click();
  await expect(dialog).toContainText("7 days and 2 images copied and checked.", { timeout: 20_000 });
  await second.keyboard.press("Escape");
  await synced(second);
  expect(cloud.files.size).toBe(2);

  // Here they can only come from the server.
  await page.goto(`${BUILT}/?date=10-03-2026`);
  await page.reload();
  await expect(page.getByText("loose & bold text")).toBeVisible({ timeout: 20_000 });
});

test("nothing that a page loads tells which day is open", async ({ page, cloud }) => {
  await page.goto(`${BUILT}/?date=${YESTERDAY}`);
  await expect(page.getByRole("button", { name: "Open settings" })).toBeVisible();
  // The search works: the page itself was asked for by its address.
  expect(cloud.sent.some(({ what }) => what.includes(YESTERDAY))).toBe(true);
  await page.reload();
  await expect(page.getByRole("button", { name: "Open settings" })).toBeVisible();
  expect(cloud.sentWith(YESTERDAY)).toEqual([]);
});

test("a reload halfway sends nothing, and sync can still be set up", async ({ page, cloud }) => {
  await page.goto(`${BUILT}/?date=${TODAY}`);
  await write(page, cloud, "Early words");
  await openSignUp(page);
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

test("one tab syncs, and another takes over when it closes", async ({ page, context, cloud }) => {
  await page.goto(`${BUILT}/?date=${TODAY}`);
  await signUp(page, cloud);
  const other = await context.newPage();
  await other.clock.install({ time: new Date("2026-12-26T12:00:00+01:00") });
  await other.goto(`${BUILT}/?date=${TODAY}`);
  await expect(indicator(other, "Other tab")).toBeVisible();
  await page.close();
  await synced(other);
});

test("offline it says so, and catches up", async ({ page, cloud }) => {
  await page.goto(`${BUILT}/?date=${TODAY}`);
  await signUp(page, cloud);
  cloud.isOnline = false;
  await write(page, cloud, "Offline words");
  await expect(indicator(page, "Offline")).toBeVisible({ timeout: 20_000 });
  cloud.isOnline = true;
  await indicator(page, "Offline").click();
  await synced(page);
  expect(cloud.records.size).toBe(1);
});

/** How often a note was sent. */
const pushes = ({ sent }: Cloud) =>
  sent.filter(({ what }) => what.startsWith("POST") && what.endsWith("/push_journal_record")).length;

test("syncs a new note after a pause, not at every keystroke", async ({ page, cloud }) => {
  await page.goto(`${BUILT}/?date=${TODAY}`);
  await signUp(page, cloud);
  // Every label that the header shows from now on.
  await page.evaluate(() => {
    const header = document.querySelector("header")!;
    const labels: string[] = [];
    const note = () => labels.push(header.textContent ?? "");
    new MutationObserver(note).observe(header, { subtree: true, childList: true, characterData: true });
    Object.assign(window, { labels });
  });
  const text = "Letters that come one by one";
  cloud.secrets.add(text);
  await composer(page).pressSequentially(text, { delay: 100 });
  await expect(indicator(page, "Saved")).toBeVisible();
  await expect.poll(() => cloud.records.size, { timeout: 20_000 }).toBe(1);
  await synced(page);
  // A slow computer may take a pause of its own, but not at every letter.
  expect(pushes(cloud)).toBeLessThan(4);
  const labels = await page.evaluate(() => (window as unknown as { labels: string[] }).labels);
  expect(labels.filter((label) => label.includes("Syncing...")).length).toBeLessThan(6);
});

test("does not wait for a pause when the page is hidden", async ({ page, cloud }) => {
  await page.goto(`${BUILT}/?date=${TODAY}`);
  await signUp(page, cloud);
  const pulls = () =>
    cloud.sent.filter(({ what }) => what.startsWith("GET") && what.includes("/journal_records")).length;
  const before = pulls();
  // From here on no pause ever ends. The jump makes one more look at the server due, which
  // must be over before anything is written.
  await page.clock.pauseAt(new Date("2026-12-26T12:30:00+01:00"));
  await expect.poll(pulls).toBeGreaterThan(before);
  await synced(page);
  await write(page, cloud, "Last words");
  await expect(indicator(page, "Saved")).toBeVisible();
  expect(cloud.records.size).toBe(0);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(() => cloud.records.size).toBe(1);
  // Whoever comes back goes on with the same entry.
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await composer(page).press("ControlOrMeta+End");
  await write(page, cloud, " and more");
  await expect(composer(page)).toHaveText("Last words and more");
});

test("signing out puts the notes aside, and signing in brings them back", async ({ page, cloud }) => {
  await page.goto(`${BUILT}/?date=${TODAY}`);
  await write(page, cloud, "Put aside");
  await signUp(page, cloud);
  cloud.isOnline = false;
  await composer(page).press("ControlOrMeta+End");
  await write(page, cloud, " and only here");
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

test("a deleted note can be restored on any device of the account, and only there", async ({
  page,
  cloud,
  device,
}) => {
  const text = "Worth restoring";
  const restore = (on: Page) => button(on, "Restore");
  /** Waits until the server has a newer version of the only note. */
  const uploaded = async (act: () => Promise<void>) => {
    const version = () => [...cloud.records.values()].map(({ change }) => change);
    const before = version();
    expect(before).toHaveLength(1);
    await act();
    await expect.poll(version, { timeout: 20_000 }).not.toEqual(before);
  };
  const clear = async (box: Locator) => {
    await box.press("ControlOrMeta+a");
    await box.press("Backspace");
  };
  await page.goto(`${BUILT}/?date=${TODAY}`);
  await write(page, cloud, text);
  await signUp(page, cloud);
  await uploaded(() => clear(composer(page)));
  await expect(restore(page)).toBeVisible();

  const second = await device();
  await second.goto(`${BUILT}/?date=${TODAY}`);
  await expect(restore(second)).toHaveCount(0);
  await signIn(second);
  await uploaded(() => restore(second).click({ timeout: 20_000 }));
  await expect(entries(second)).toHaveText(text);
  await expect(restore(second)).toHaveCount(0);

  // Here it can only come from the server.
  await page.reload();
  await expect(entries(page)).toHaveText(text, { timeout: 20_000 });
  await expect(restore(page)).toHaveCount(0);

  // Whoever uses the browser next must not be offered it.
  await uploaded(() => clear(entries(page)));
  await expect(restore(page)).toBeVisible();
  await synced(page);
  await button(page, "Open settings").click();
  await button(page, "Sign out").click();
  const dialog = page.getByRole("dialog", { name: "Account" });
  await dialog.getByRole("button", { name: "Sign out" }).click();
  await expect(indicator(page, "Sign in")).toBeVisible();
  await expect(composer(page)).toBeVisible();
  await expect(restore(page)).toHaveCount(0);
  await signIn(page);
  await expect(restore(page)).toBeVisible({ timeout: 20_000 });
});

test("a reset link asks for a new password, then for the recovery key", async ({ page, cloud, device }) => {
  await page.goto(`${BUILT}/?date=${TODAY}`);
  await write(page, cloud, "Worth keeping");
  const recoveryKey = await signUp(page, cloud);
  const second = await device();
  await second.goto(BUILT);
  await openSignIn(second);
  await second.getByLabel("Email").fill(EMAIL);
  await button(second, "Forgot password?").click();
  await expect(indicator(second, "Check email")).toBeAttached();
  expect(cloud.sent.some(({ what }) => what.includes("/auth/v1/recover"))).toBe(true);
  await second.goto("about:blank");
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

test("a link from an email works in a tab where the app is open", async ({ page, cloud, device }) => {
  await page.goto(`${BUILT}/?date=${TODAY}`);
  await signUp(page, cloud);
  const second = await device();
  await second.goto(`${BUILT}/?date=${TODAY}`);
  await write(second, cloud, "Typed just before");
  const token = cloud.tokenFor(cloud.users[0]);
  const link = `#access_token=${token}&refresh_token=refresh-${cloud.users[0].id}&type=recovery`;
  // Only the part after `#` changes, so the browser does not load the page by itself.
  await second.evaluate((hash) => void (location.hash = hash), link);
  await expect(second.getByText("Set new password")).toBeVisible();
  expect(second.url()).not.toContain("access_token");
  await second.keyboard.press("Escape");
  await second.goto(`${BUILT}/?date=${TODAY}`);
  await expect(entries(second)).toHaveText("Typed just before");
});

test("the form says what is wrong, and sends nothing that is no address", async ({ page, cloud }) => {
  await page.goto(`${BUILT}/?date=${TODAY}`);
  await openSignIn(page);
  const dialog = page.getByRole("dialog", { name: "Account" });
  await expect(dialog.getByRole("heading", { name: "Sign in to Ichinichi" })).toBeVisible();
  await button(page, "Sign up").click();
  await expect(dialog.getByRole("heading", { name: "Create an account" })).toBeVisible();
  await button(page, "Sign in").last().click();
  // The other form has a password field of its own.
  await expect(dialog.getByRole("heading", { name: "Sign in to Ichinichi" })).toBeVisible();

  const submit = dialog.getByRole("button", { name: "Sign in", exact: true }).first();
  await page.getByLabel("Email").fill("no address");
  await page.getByLabel("Password").fill(PASSWORD);
  await submit.click();
  await expect(page.getByLabel("Email")).toBeFocused();
  expect(cloud.sent.filter(({ what }) => what.includes("/auth/"))).toEqual([]);

  await page.getByLabel("Email").fill(EMAIL);
  await submit.click();
  await expect(dialog.getByRole("alert")).toHaveText(/password/i, { timeout: 20_000 });
  // Only choosing a password needs the word list.
  expect(wordLists(cloud)).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(indicator(page, "Sign in")).toBeVisible();
});

test("checks a new password with a word list that loads only then, and derives keys in a worker", async ({
  page,
  cloud,
}) => {
  const weak = "password1234";
  cloud.secrets.add(weak);
  const workers: string[] = [];
  page.on("worker", (worker) => workers.push(worker.url()));
  await page.goto(`${BUILT}/?date=${TODAY}`);
  await openSignUp(page);
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password").fill(weak);
  expect(wordLists(cloud)).toEqual([]);
  await button(page, "Create account").click();
  await expect(page.getByRole("alert")).toHaveText(/easy to guess/, { timeout: 20_000 });
  expect(wordLists(cloud)).not.toEqual([]);
  expect(workers).toEqual([]);
  expect(cloud.users).toEqual([]);

  await page.getByLabel("Password").fill(PASSWORD);
  await button(page, "Create account").click();
  await expect(page.getByTestId("recovery-key")).toBeVisible({ timeout: 20_000 });
  expect(workers).toEqual([expect.stringContaining("derive.worker")]);
});
