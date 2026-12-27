import type { Page } from "@playwright/test";
import { composer, entries, expect, open, stored, test, TODAY, YESTERDAY } from "./app";

const div = (text: string) => `<div>${text}</div>`;
const note = (page: Page) => page.getByRole("textbox", { name: "Note" });
const restore = (page: Page) => page.getByRole("button", { name: "Restore" });
const sun = {
  icon: "☀️",
  temperatureHigh: 20,
  temperatureLow: 10,
  unit: "C",
  city: "Athens",
} as const;

test("a note that was cleared can be restored, also after a reload", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  await page.evaluate(([day, blocks, weather]) => window.harness.write(day, { blocks, weather }), [
    YESTERDAY,
    [div("dear diary"), div("a long day")],
    sun,
  ] as const);
  await expect(note(page)).toHaveText("dear diarya long day");
  await expect(restore(page)).toHaveCount(0);

  await note(page).press("ControlOrMeta+a");
  await note(page).press("Backspace");
  await expect(page.getByText("This note was deleted")).toBeVisible();
  await open(page, `/?date=${YESTERDAY}`);
  await restore(page).click();
  await expect(note(page)).toHaveText("dear diarya long day");
  await expect(restore(page)).toHaveCount(0);
  const after = await page.evaluate((day) => window.harness.read(day), YESTERDAY);
  expect(after?.weather).toEqual(sun);
});

test("a note that another device deleted can be restored", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  await note(page).pressSequentially("dear diary");
  await stored(page, YESTERDAY, "dear diary");
  await page.evaluate((day) => window.harness.writeElsewhere(day, () => []), YESTERDAY);
  await expect(note(page)).toHaveText("");
  await restore(page).click();
  await expect(note(page)).toHaveText("dear diary");
});

for (const isStored of [false, true]) {
  test(`restoring keeps new text in the entry box that is ${isStored ? "just" : "not yet"} stored`, async ({
    page,
  }) => {
    await open(page, `/?date=${TODAY}`);
    await page.evaluate(
      async ([day, blocks]) => {
        await window.harness.write(day, { blocks });
        await window.harness.write(day, { blocks: [] });
      },
      [
        TODAY,
        ['<hr data-timestamp="2026-12-26T08:00:00.000Z" contenteditable="false">', div("old text")],
      ] as const,
    );
    await expect(restore(page)).toBeVisible();
    // The offer stays, because the screen does not hear of the new text or storing it fails.
    await page.evaluate(
      (deaf) => (deaf ? window.harness.setDeaf(true) : window.harness.setFull(true)),
      isStored,
    );
    await composer(page).pressSequentially("new text");
    if (isStored) await stored(page, TODAY, "new text");
    else await expect(page.getByText("Not saved.")).toBeVisible();
    await page.evaluate(() => {
      window.harness.setDeaf(false);
      window.harness.setFull(false);
    });
    await restore(page).click();

    await expect(composer(page)).toHaveText("new text");
    await expect(entries(page)).toHaveText(["old text"]);
    await stored(page, TODAY, "new text");
    await stored(page, TODAY, "old text");
    await expect(restore(page)).toHaveCount(0);
    await expect(page.getByText("new text")).toHaveCount(1);
    await expect(page.getByText("old text")).toHaveCount(1);
  });
}

test("says when restoring failed, and tries again", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  await page.evaluate(
    async ([day, blocks]) => {
      await window.harness.write(day, { blocks });
      await window.harness.write(day, { blocks: [] });
      window.harness.setFull(true);
    },
    [YESTERDAY, [div("dear diary")]] as const,
  );
  await restore(page).click();
  await expect(page.getByRole("alert")).toContainText("Not restored. This device is out of space.");
  await page.evaluate(() => window.harness.setFull(false));
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(note(page)).toHaveText("dear diary");
});
