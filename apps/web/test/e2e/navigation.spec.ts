import { composer, expect, open, stored, test, TODAY, YESTERDAY } from "./app";

test("says that the development version does not encrypt", async ({ page }) => {
  await open(page);
  await expect(page.getByTestId("not-encrypted")).toBeVisible();
});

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
  await page.reload();
  await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
});
