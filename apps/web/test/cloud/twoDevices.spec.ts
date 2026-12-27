import { expect, test as base, type BrowserContext, type Page } from "@playwright/test";
import { cloudUrl } from "../../playwright.cloud.config";

/*
 * Two browser profiles and a real Supabase: the throwaway one that
 * packages/remote-supabase/scripts/local-supabase.sh starts. The clock is real too,
 * because the server checks the time in its tokens.
 */

const PASSWORD = "sturdy walnut ferry 27";

interface Device {
  readonly page: Page;
  isOnline: boolean;
}

const test = base.extend<{ device: () => Promise<Device> }>({
  device: async ({ browser, baseURL }, provide) => {
    const made: BrowserContext[] = [];
    const errors: string[] = [];
    await provide(async () => {
      const context = await browser.newContext();
      made.push(context);
      const page = await context.newPage();
      page.on("pageerror", (error) => errors.push(String(error)));
      const device: Device = { page, isOnline: true };
      await context.route(
        // The server may be on this computer as well, with a port of its own.
        ({ origin }) => origin !== baseURL,
        (route) => {
          const isCloud = route.request().url().startsWith(cloudUrl);
          return isCloud && device.isOnline ? route.continue() : route.abort();
        },
      );
      await page.addInitScript(() => {
        localStorage.setItem("dailynote_intro_seen_v1", "1");
        localStorage.setItem("dailynote_show_weather_v1", "false");
      });
      await page.goto("/");
      await today(page);
      return device;
    });
    await Promise.all(made.map((context) => context.close()));
    expect(errors).toEqual([]);
  },
});

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const header = (page: Page, label: string) =>
  page.locator("header").getByRole("button", { name: label });
const synced = (page: Page) => expect(header(page, "Synced")).toBeVisible({ timeout: 20_000 });
const composer = (page: Page) => page.getByRole("textbox", { name: "New entry" });
const entry = (page: Page) => page.getByRole("textbox", { name: /^Entry/ }).first();
const newEmail = () => `${crypto.randomUUID()}@example.test`;

async function today(page: Page) {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  await page.goto(`/?date=${pad(now.getDate())}-${pad(now.getMonth() + 1)}-${now.getFullYear()}`);
  await expect(composer(page)).toBeVisible();
}

async function fillIn(page: Page, email: string) {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
}

async function signUp({ page }: Device, email: string) {
  await header(page, "Sign in").click();
  await button(page, "Sign up").click();
  // The other form has a password field of its own.
  await expect(button(page, "Create account")).toBeVisible();
  await fillIn(page, email);
  await button(page, "Create account").click();
  const shown = page.getByTestId("recovery-key");
  await expect(shown).toBeVisible({ timeout: 20_000 });
  const key = (await shown.textContent()) ?? "";
  await button(page, "I have saved it").click();
  await page.getByLabel("Recovery key").fill(key);
  await button(page, "Turn on sync").click();
  await synced(page);
  // What was written before is then an entry, and no longer in the box for a new one.
  await page.reload();
  await expect(composer(page)).toBeVisible();
  await synced(page);
}

async function signIn({ page }: Device, email: string) {
  await header(page, "Sign in").click();
  await fillIn(page, email);
  const dialog = page.getByRole("dialog", { name: "Account" });
  await dialog.getByRole("button", { name: "Sign in", exact: true }).first().click();
  await synced(page);
}

test("what one device writes appears on the other while it is open, and back", async ({ device }) => {
  const [first, second] = [await device(), await device()];
  const email = newEmail();
  await composer(first.page).pressSequentially("From the first");
  await signUp(first, email);
  await signIn(second, email);
  await expect(entry(second.page)).toHaveText("From the first");

  await entry(second.page).click();
  await second.page.keyboard.press("ControlOrMeta+End");
  await second.page.keyboard.type(", and the second");
  await expect(entry(first.page)).toHaveText("From the first, and the second", { timeout: 20_000 });
});

test("edits made on both without a connection are all kept, the same on both", async ({ device }) => {
  const [first, second] = [await device(), await device()];
  const email = newEmail();
  await composer(first.page).pressSequentially("Shared");
  await signUp(first, email);
  await signIn(second, email);
  await expect(entry(second.page)).toHaveText("Shared");

  for (const [one, words] of [[first, " one"], [second, " two"]] as const) {
    const { page } = one;
    one.isOnline = false;
    await entry(page).click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type(words);
    await expect(header(page, "Offline")).toBeVisible({ timeout: 20_000 });
  }
  for (const one of [first, second]) {
    one.isOnline = true;
    await header(one.page, "Offline").click();
  }
  const textOf = ({ page }: Device) =>
    page.getByRole("textbox", { name: /^Entry/ }).allInnerTexts().then((all) => all.join("\n"));
  for (const words of ["Shared one", "Shared two"]) {
    await expect.poll(() => textOf(first), { timeout: 20_000 }).toContain(words);
  }
  await expect
    .poll(async () => (await textOf(first)) === (await textOf(second)), { timeout: 20_000 })
    .toBe(true);
  for (const { page } of [first, second]) await synced(page);
});

test("a note deleted on one device goes away on the other", async ({ device }) => {
  const [first, second] = [await device(), await device()];
  const email = newEmail();
  await composer(first.page).pressSequentially("Short lived");
  await signUp(first, email);
  await signIn(second, email);
  await entry(second.page).click();
  await second.page.keyboard.press("ControlOrMeta+a");
  await second.page.keyboard.press("Backspace");
  await expect(first.page.getByText("Short lived")).toHaveCount(0, { timeout: 20_000 });
  await synced(first.page);
});

const pictures = (page: Page) => page.locator("[contenteditable] img[data-state=Picture]");
const widths = (page: Page) =>
  pictures(page).evaluateAll((all) => all.map((one) => (one as HTMLImageElement).naturalWidth));

async function addImage({ page }: Device, width: number) {
  const data = await page.evaluate((size) => {
    const canvas = Object.assign(document.createElement("canvas"), { width: size, height: 30 });
    canvas.getContext("2d")?.fillRect(0, 0, size, 30);
    return canvas.toDataURL("image/png");
  }, width);
  const chooser = page.waitForEvent("filechooser");
  await button(page, "Insert image").click();
  await (await chooser).setFiles({
    name: `${width}.png`,
    mimeType: "image/png",
    buffer: Buffer.from(data.split(",")[1], "base64"),
  });
}

test("images reach the other device, and stay there without a connection", async ({ device }) => {
  const [first, second] = [await device(), await device()];
  const email = newEmail();
  // One from before there was an account, and one that is added while both are open.
  await composer(first.page).pressSequentially("Look");
  await addImage(first, 40);
  await expect.poll(() => widths(first.page)).toEqual([40]);
  await signUp(first, email);
  await signIn(second, email);
  await expect.poll(() => widths(second.page), { timeout: 20_000 }).toEqual([40]);
  await addImage(first, 50);
  await expect
    .poll(async () => (await widths(second.page)).sort(), { timeout: 20_000 })
    .toEqual([40, 50]);

  second.isOnline = false;
  await second.page.reload();
  await expect.poll(async () => (await widths(second.page)).sort()).toEqual([40, 50]);
});
