import { composer, expect, open, stored, test, TODAY, YESTERDAY } from "./app";

const p = (text: string) => `<div>${text}</div>`;
const run = '<div data-section-type="run">+run</div>';

test("search opens with the keyboard, finds text and opens the note", async ({ page }) => {
  await open(page);
  await page.evaluate(
    async ([first, second]) => {
      await window.harness.write("01-12-2026", { blocks: [first] });
      await window.harness.write("02-12-2026", { blocks: [second] });
    },
    [p("tea in the garden"), p("a green <b>te</b>a")],
  );
  await page.keyboard.press("ControlOrMeta+k");
  const input = page.getByRole("combobox", { name: "Search notes" });
  await expect(input).toBeFocused();
  await input.pressSequentially("TEA");
  await expect(page.getByText("2 notes found")).toBeVisible();
  await expect(page.locator("mark")).toHaveText(["tea", "tea"]);

  // Typing in the middle must not move the caret.
  await input.press("Home");
  await input.pressSequentially("a green ");
  await expect(input).toHaveValue("a green TEA");
  await expect(page.getByText("1 note found")).toBeVisible();
  await input.press("Enter");
  await expect(input).toBeHidden();
  await expect(page).toHaveURL(/date=02-12-2026/);
  expect(page.url()).not.toMatch(/tea/i);
});

test("the focus returns when the search is closed", async ({ page }) => {
  await open(page);
  const button = page.getByRole("button", { name: "Search notes" });
  await button.click();
  await expect(page.getByRole("combobox", { name: "Search notes" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(button).toBeFocused();
  await expect(page.getByRole("dialog", { name: "Search" })).toBeHidden();
});

test("a pinned habit has dots and a streak, and is still there after a reload", async ({ page }) => {
  await open(page);
  await page.evaluate(
    async ([today, yesterday, block]) => {
      await window.harness.write(today, { blocks: [block] });
      await window.harness.write(yesterday, { blocks: [block] });
    },
    [TODAY, YESTERDAY, run],
  );
  await page.getByRole("button", { name: "Open settings" }).click();
  await page.getByRole("switch", { name: "Track run as a habit" }).click();
  const cell = page.getByRole("button", { name: /December 25, 2026.*habit: run/ });
  await expect(cell).toBeAttached();
  await expect
    .poll(() => page.evaluate(() => JSON.stringify({ ...localStorage })))
    .toContain("ichinichi_sealed_v1:");
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).not.toMatch(/\brun\b/);

  await page.goto(`/?date=${TODAY}`);
  await expect(page.getByLabel("Habit streaks")).toHaveText("2 run");
});

test("the settings open the notes of a section type", async ({ page }) => {
  await open(page);
  await page.evaluate((block) => window.harness.write("01-12-2026", { blocks: [block] }), run);
  await page.getByRole("button", { name: "Open settings" }).click();
  await page.getByRole("button", { name: "run, 1 day" }).click();
  await expect(page.getByRole("combobox")).toBeFocused();
  await expect(page.getByText("1 note found")).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Settings" })).toBeHidden();
});

test("a chip starts a section in the new entry, which counts once it is stored", async ({ page }) => {
  await open(page);
  await page.evaluate((block) => window.harness.write("01-12-2026", { blocks: [block] }), run);
  await page.getByRole("button", { name: "Open settings" }).click();
  await page.getByRole("switch", { name: "Track run as a habit" }).click();
  await page.goto(`/?date=${TODAY}`);
  await expect(page.getByLabel("Habit streaks")).toHaveText("0 run");
  await page.getByRole("group", { name: "Habits" }).getByRole("button", { name: "run" }).click();
  await page.keyboard.type("in the rain");
  await expect(composer(page)).toHaveText("+runin the rain");
  await stored(page, TODAY, "in the rain");
  await expect(page.getByRole("button", { name: "run, done today" })).toBeVisible();
  await expect(page.getByLabel("Habit streaks")).toHaveText("1 run");
});
