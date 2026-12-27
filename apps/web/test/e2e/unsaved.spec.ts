import type { Page } from "@playwright/test";
import { composer, entries, expect, open, stored, test, TODAY } from "./app";

/** The ways to lose text that were found in the current app. See also `writing.spec.ts`. */

/** The last word comes in the same moment as the reload, so no save can finish. */
const typeAndReload = async (page: Page, lastWord: string) => {
  const typed = page.evaluate((text) => {
    document.execCommand("insertText", false, text);
    location.reload();
  }, lastWord);
  await Promise.all([page.waitForEvent("load"), typed]);
  await page.waitForFunction(() => "harness" in window);
};

const withSavedEntry = async (page: Page) => {
  await open(page, `/?date=${TODAY}`);
  await composer(page).pressSequentially("saved");
  await composer(page).press("ControlOrMeta+Enter");
  await expect(entries(page)).toHaveText(["saved"]);
  await stored(page, TODAY, "saved");
};

test("text in the box survives when the tab is closed at once", async ({ page, context }) => {
  await open(page, `/?date=${TODAY}`);
  const next = await context.newPage();
  await composer(page).pressSequentially("every last letter of this");
  await page.close({ runBeforeUnload: true });
  await open(next, `/?date=${TODAY}`);
  await stored(next, TODAY, "every last letter of this");
});

test("an unfinished edit of a saved entry survives an immediate reload", async ({ page }) => {
  await withSavedEntry(page);
  await entries(page).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" and");
  await typeAndReload(page, " changed");
  await stored(page, TODAY, "saved and changed");
  await expect(entries(page)).toHaveText(["saved and changed"]);
});

for (const leave of ["stays open", "is reloaded at once"] as const) {
  test(`an edit of an entry that was reached without a click is saved: the page ${leave}`, async ({ page }) => {
    await withSavedEntry(page);
    await entries(page).focus();
    await page.keyboard.press("End");
    await page.keyboard.type(" by");
    if (leave === "is reloaded at once") await typeAndReload(page, " key");
    else await page.keyboard.type(" key");
    await stored(page, TODAY, "saved by key");
    await expect(entries(page)).toHaveText(["saved by key"]);
  });
}
