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

for (const [name, day] of [
  ["today", TODAY],
  ["an older day", YESTERDAY],
] as const) {
  test(`a note that was just cleared comes back exactly as it was: ${name}`, async ({ page }) => {
    await open(page, `/?date=${day}`);
    const blocks = [div("dear diary"), div("a long day")];
    await page.evaluate(([on, text]) => window.harness.write(on, { blocks: text }), [
      day,
      blocks,
    ] as const);
    const text = day === TODAY ? entries(page) : note(page);
    await expect(text).toHaveText("dear diarya long day");
    await text.press("ControlOrMeta+a");
    await text.press("Backspace");
    await restore(page).click();
    await expect(text).toHaveText("dear diarya long day");
    await expect(restore(page)).toHaveCount(0);
    const read = () => page.evaluate(async (on) => (await window.harness.read(on))?.blocks, day);
    expect(await read()).toEqual(blocks);
    // Nothing was in conflict, so nobody should be told of two versions.
    await expect(page.getByText(/both/i)).toHaveCount(0);
  });
}

for (const [name, day] of [
  ["today", TODAY],
  ["an older day", YESTERDAY],
] as const) {
  test(`a note that is deleted letter by letter comes back whole: ${name}`, async ({ page }) => {
    await open(page, `/?date=${day}`);
    const blocks = [div("dear"), div("diary")];
    await page.evaluate(([on, text]) => window.harness.write(on, { blocks: text }), [
      day,
      blocks,
    ] as const);
    const text = day === TODAY ? entries(page) : note(page);
    await expect(text).toHaveText("deardiary");
    await text.press("ControlOrMeta+End");
    // Nine letters and the end of a line. The pauses let the editor store in between.
    for (let presses = 0; presses < 10; presses++) await page.keyboard.press("Backspace", { delay: 30 });
    await restore(page).click();
    await expect(text).toHaveText("deardiary");
    const read = () => page.evaluate(async (on) => (await window.harness.read(on))?.blocks, day);
    await expect.poll(read).toEqual(blocks);
  });
}

test("a day whose note was deleted stays open, and new text replaces the old for good", async ({
  page,
}) => {
  // Not yesterday, which can be edited whatever it contains.
  const older = "10-12-2026";
  await open(page, `/?date=${older}`);
  await page.evaluate(
    async ([day, blocks]) => {
      await window.harness.write(day, { blocks });
      await window.harness.write(day, { blocks: [] });
    },
    [older, [div("dear diary")]] as const,
  );
  await open(page, `/?date=${older}`);
  await expect(restore(page)).toBeVisible();
  await expect(page.getByText("Read only")).toHaveCount(0);
  await note(page).pressSequentially("another day");
  await stored(page, older, "another day");
  await expect(restore(page)).toHaveCount(0);
  await open(page, `/?date=${older}`);
  await expect(page.getByText("another day")).toBeVisible();
  await expect(page.getByText("dear diary")).toHaveCount(0);
  await expect(restore(page)).toHaveCount(0);
});

for (const width of [1280, 860, 390]) {
  test(`the offer stands inside the note and clear of the date at ${width} pixels`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 720 });
    // More than a month ago, so this day is closed, and its header is the longest.
    const closed = "02-09-2026";
    await open(page, `/?date=${closed}`);
    await page.evaluate(
      async ([day, blocks]) => {
        await window.harness.write(day, { blocks });
        await window.harness.write(day, { blocks: [] });
      },
      [closed, [div("dear diary")]] as const,
    );
    await expect(page.getByText("Read only")).toBeVisible();
    const edges = async (text: string) => {
      const box = await page.getByText(text).first().boundingBox();
      if (!box) throw new Error(`Not on the screen: ${text}`);
      return { ...box, right: box.x + box.width, bottom: box.y + box.height };
    };
    await expect(restore(page)).toBeInViewport({ ratio: 1 });
    // Until it has moved into its place.
    await page.waitForTimeout(300);
    const offer = await edges("This note was deleted");
    const pane = await page.evaluate(() => {
      let element = document.querySelector("h1") as HTMLElement;
      while (getComputedStyle(element).overflowY !== "auto")
        element = element.parentElement as HTMLElement;
      const { left, top, right } = element.getBoundingClientRect();
      return { left, top, right };
    });
    expect(offer.y).toBeGreaterThan(pane.top);
    expect(offer.x).toBeGreaterThan(pane.left);
    expect((await edges("Restore")).right).toBeLessThan(pane.right);
    for (const text of ["September 2, 2026", "Read only", "Jump to today"])
      expect(offer.y).toBeGreaterThanOrEqual((await edges(text)).bottom);
    expect(offer.bottom).toBeLessThanOrEqual((await edges("Nothing written")).y);
    await restore(page).click();
    await expect(page.getByText("dear diary")).toBeVisible();
  });
}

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
