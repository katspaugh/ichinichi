import type { Page } from "@playwright/test";
import { composer, expect, open, stored, test, TODAY, YESTERDAY } from "./app";

/** Everything that the page logs. */
function logOf(page: Page) {
  const logged: string[] = [];
  page.on("console", (message) => logged.push(message.text()));
  return logged;
}
/** What is stored of the pinned habits: encrypted, and a moment after the click. */
const storedList = (page: Page) =>
  page.evaluate(() => {
    const key = Object.keys(localStorage).find((name) => name.startsWith("ichinichi_sealed_v1:"));
    return key ? localStorage[key] : null;
  });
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
  await expect.poll(() => storedList(page)).not.toBeNull();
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
  await expect.poll(() => storedList(page)).not.toBeNull();
  await page.goto(`/?date=${TODAY}`);
  await expect(page.getByLabel("Habit streaks")).toHaveText("0 run");
  await page.getByRole("group", { name: "Habits" }).getByRole("button", { name: "run" }).click();
  await page.keyboard.type("in the rain");
  await expect(composer(page)).toHaveText("+runin the rain");
  await stored(page, TODAY, "in the rain");
  await expect(page.getByRole("button", { name: "run, done today" })).toBeVisible();
  await expect(page.getByLabel("Habit streaks")).toHaveText("1 run");
});

test("the keyboard stays in the search, also after a click on its text", async ({ page }) => {
  await open(page);
  await page.evaluate((block) => window.harness.write("01-12-2026", { blocks: [block] }), p("tea"));
  await page.keyboard.press("ControlOrMeta+k");
  const input = page.getByRole("combobox", { name: "Search notes" });
  await expect(input).toBeFocused();
  await input.pressSequentially("tea");
  await expect(page.getByText("1 note found")).toBeVisible();
  for (const key of ["Tab", "Tab", "Shift+Tab", "Shift+Tab"]) {
    await page.keyboard.press(key);
    await expect(input).toBeFocused();
  }
  await page.getByText("1 note found").click();
  await expect(input).not.toBeFocused();
  await page.keyboard.press("Tab");
  await expect(input).toBeFocused();
  await page.getByText("1 note found").click();
  await page.keyboard.press("Escape");
  await expect(input).toBeHidden();
});

test("a match is in view on a phone, however wide the text around it is", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const wide = "W".repeat(60);
  await page.evaluate(
    ([note]) => window.harness.write("01-12-2026", { blocks: [note] }),
    [p(`${wide} needle ${wide}`)],
  );
  await page.getByRole("button", { name: "Search notes" }).click();
  await page.getByRole("combobox").fill("needle");
  const match = page.locator("mark");
  await expect(match).toBeInViewport({ ratio: 1 });
  const [box, row] = [await match.boundingBox(), await page.getByRole("option").boundingBox()];
  if (!box || !row) throw new Error("not on screen");
  expect(box.x).toBeGreaterThan(row.x);
  expect(box.x + box.width).toBeLessThan(row.x + row.width);
});

test("notes, queries and tags are neither logged nor in the address", async ({ page }) => {
  const logged = logOf(page);
  const addresses: string[] = [];
  page.on("framenavigated", (frame) => addresses.push(frame.url()));
  await open(page);
  const blocks = [p("a wordofnote"), '<div data-section-type="wordoftag">+wordoftag</div>'];
  await page.evaluate((all) => window.harness.write("01-12-2026", { blocks: all }), blocks);
  await page.getByRole("button", { name: "Open settings" }).click();
  await page.getByRole("switch", { name: "Track wordoftag as a habit" }).click();
  await page.getByRole("button", { name: "wordoftag, 1 day" }).click();
  await page.getByRole("combobox").fill("wordofnote");
  await expect(page.getByText("1 note found")).toBeVisible();
  await page.getByRole("combobox").fill("wordofquery");
  await expect(page.getByText(/No notes found/)).toBeVisible();
  await page.evaluate(() => window.harness.setFull(true));
  await page.getByRole("combobox").fill("wordofnote");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/date=01-12-2026/);
  const kept = await page.evaluate(() => JSON.stringify({ ...localStorage }));
  expect([...logged, ...addresses, page.url(), kept].join("\n")).not.toMatch(/wordof/);
});

test("a list of habits that cannot be read is kept until the user starts a new one", async ({ page }) => {
  await open(page);
  const block = '<div data-section-type="run">+run</div>';
  await page.evaluate((run) => window.harness.write("01-12-2026", { blocks: [run] }), block);
  const settings = page.getByRole("button", { name: "Open settings" });
  const pin = page.getByRole("switch", { name: "Track run as a habit" });
  await settings.click();
  await pin.click();
  await expect(pin).toBeChecked();
  await expect.poll(() => storedList(page)).not.toBeNull();
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("ichinichi_sealed")) localStorage[key] = "damaged";
    }
  });
  await page.reload();
  await settings.click();
  await expect(page.getByText("Your habits cannot be read.")).toBeVisible();
  await expect(pin).toBeDisabled();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Your habits cannot be read.")).toBeVisible();
  expect(await storedList(page)).toBe("damaged");
  await page.getByRole("button", { name: "Start a new list" }).click();
  await expect(page.getByText("Your habits cannot be read.")).toBeHidden();
  await expect(pin).not.toBeChecked();
  await expect.poll(() => storedList(page)).not.toBe("damaged");
  const empty = await storedList(page);
  await pin.click();
  await expect(pin).toBeChecked();
  await expect.poll(() => storedList(page)).not.toBe(empty);
  await page.reload();
  await settings.click();
  await expect(pin).toBeChecked();
});
