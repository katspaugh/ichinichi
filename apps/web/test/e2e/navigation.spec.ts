import type { Locator, Page } from "@playwright/test";
import { composer, expect, open, stored, test, TODAY, YESTERDAY } from "./app";

/** A setting is stored a moment after the click, and a reload does not wait for it. */
const setting = (page: Page, name: string, value: string) =>
  expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), `dailynote_${name}_v1`))
    .toBe(value);

test("opens days and years, and goes back and forward", async ({ page }) => {
  await open(page);
  await expect(page.getByText("2026", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Saturday, December 26, 2026" }).click();
  await expect(page).toHaveURL(`/?date=${TODAY}`);
  await page.getByRole("button", { name: "Go to year view" }).click();
  await page.getByRole("button", { name: "Previous year" }).click();
  await expect(page).toHaveURL("/?year=2025");
  await page.goBack();
  await page.goBack();
  await expect(composer(page)).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL("/?year=2026");
});

test("corrects addresses that lead nowhere", async ({ page }) => {
  await open(page, "/?date=27-12-2026");
  await expect(page).toHaveURL(`/?date=${TODAY}`);
  await open(page, "/?month=2024-03");
  await expect(page).toHaveURL("/?year=2024");
});

test("opens an address that is typed by hand, and keeps it over a reload", async ({ page }) => {
  await open(page, `/?date=${TODAY}`);
  await expect(composer(page)).toBeVisible();
  await open(page, "/?year=2024");
  await expect(page.getByText("2024", { exact: true })).toBeVisible();
  await open(page, "/?date=01-01-2030");
  await expect(page).toHaveURL(`/?date=${TODAY}`);
  // As the user does it. In Firefox, `page.reload` adds an entry to the history.
  const loaded = page.waitForEvent("load");
  await page.evaluate(() => void setTimeout(() => location.reload()));
  await loaded;
  await expect(composer(page)).toBeVisible();
  await expect(page).toHaveURL(`/?date=${TODAY}`);
  await page.goBack();
  await expect(page.getByText("2024", { exact: true })).toBeVisible();
});

test("corrects an address without adding to the history", async ({
  page,
  browserName,
}) => {
  await open(page, "/?date=27-12-2026");
  await expect(page).toHaveURL(`/?date=${TODAY}`);
  // Only Firefox does not count the empty page that a tab begins with.
  expect(await page.evaluate(() => history.length)).toBe(browserName === "firefox" ? 1 : 2);
});

test("arrow keys move between notes, but not while writing", async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.harness.write("01-11-2026", { blocks: ["<div>old</div>"] }));
  await open(page, `/?date=${TODAY}`);
  await composer(page).pressSequentially("ab");
  await composer(page).press("ArrowLeft");
  await expect(page).toHaveURL(`/?date=${TODAY}`);
  await stored(page, TODAY, "ab");
  await composer(page).blur();
  await page.keyboard.press("ArrowLeft");
  await expect(page).toHaveURL("/?date=01-11-2026");
  await expect(page.getByText("Read only")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(page).toHaveURL(`/?date=${TODAY}`);
  await page.getByRole("button", { name: "Previous month" }).click();
  await expect(page).toHaveURL("/?date=01-11-2026");
  await page.getByRole("button", { name: "Jump to today" }).click();
  await expect(page).toHaveURL(`/?date=${TODAY}`);
});

test("remembers the last view, the theme and the first day of the week", async ({ page }) => {
  await open(page, "/?year=2026");
  await page.getByRole("button", { name: "Open settings" }).click();
  await page.getByRole("button", { name: "Dark" }).click();
  await page.getByRole("button", { name: "Mon", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Settings" })).toBeHidden();
  await page.getByRole("button", { name: "Friday, December 25, 2026" }).click();
  await setting(page, "theme", "dark");
  await setting(page, "week_start", "1");
  await setting(page, "view_preference", "day");
  await open(page, "/");
  await expect(page).toHaveURL(`/?date=${TODAY}`);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("button", { name: "Set week start to Sunday" })).toBeVisible();
});

test("introduces itself once", async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("again")) localStorage.removeItem("dailynote_intro_seen_v1");
    sessionStorage.setItem("again", "1");
  });
  await open(page);
  await expect(page.getByRole("dialog", { name: "Welcome to Ichinichi" })).toBeVisible();
  await page.getByRole("button", { name: "Get started" }).click();
  await open(page);
  await expect(page.getByRole("button", { name: "Open settings" })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Welcome to Ichinichi" })).toHaveCount(0);
});

test("says why it cannot start when storage is not available", async ({ page }) => {
  await page.addInitScript(() => {
    IDBFactory.prototype.open = () => {
      throw new DOMException("denied", "SecurityError");
    };
  });
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("does not let the app store anything");
});

test("the chosen theme is there before the app's code arrives", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("dailynote_theme_v1", "dark"));
  await page.route("**/main.tsx*", () => undefined);
  await page.goto("/", { waitUntil: "commit" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("#root")).toBeEmpty();
});

test("remembers that the month beside the day is hidden", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await setting(page, "sidebar_collapsed", "1");
  await page.reload();
  await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
});

test("a month's name opens its latest note, and Sunday's name moves the start of the week", async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    for (const day of ["03-10-2026", "20-10-2026"]) {
      await window.harness.write(day, { blocks: ["<div>x</div>"] });
    }
  });
  await page.getByRole("button", { name: "Set week start to Monday" }).first().click();
  await expect(page.getByRole("button", { name: "Set week start to Sunday" })).toHaveCount(12);
  await page.getByRole("button", { name: "View October" }).click();
  await expect(page).toHaveURL("/?date=20-10-2026");
  await open(page, `/?date=${TODAY}`);
  await expect(page.getByTitle(/moon|gibbous|crescent|quarter/i)).toBeVisible();
});

test("settings close with the cross and with a click beside them", async ({ page }) => {
  await open(page);
  const settings = page.getByRole("dialog", { name: "Settings" });
  const openIt = () => page.getByRole("button", { name: "Open settings" }).click();
  await openIt();
  await page.getByRole("button", { name: "Close settings" }).click();
  await expect(settings).toBeHidden();
  await openIt();
  await expect(settings).toBeVisible();
  await page.mouse.click(20, 300);
  await expect(settings).toBeHidden();
});

for (const width of [1920, 1280, 1000, 860, 769]) {
  test(`the date is clear of the logo while the month is hidden at ${width} pixels`, async ({ page }) => {
    await page.setViewportSize({ width, height: 720 });
    await page.addInitScript(() => localStorage.setItem("dailynote_sidebar_collapsed_v1", "1"));
    await open(page, `/?date=${TODAY}`);
    await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
    const edges = async (item: Locator) => {
      const box = await item.boundingBox();
      if (!box) throw new Error("Not on the screen");
      return { left: box.x, right: box.x + box.width };
    };
    const date = await edges(page.getByRole("heading", { level: 1 }));
    const logo = await edges(page.getByRole("button", { name: "Go to year view" }));
    expect(date.left).toBeGreaterThanOrEqual(logo.right);
    // In narrower windows the note begins under the logo, so there the date cannot stand over it.
    if (width > 930) {
      const text = await edges(composer(page));
      expect(Math.abs(date.left - text.left)).toBeLessThanOrEqual(1);
    }
  });
}
