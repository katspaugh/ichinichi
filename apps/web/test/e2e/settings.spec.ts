import { readFile } from "node:fs/promises";
import { strFromU8, unzipSync } from "fflate";
import { expect, open, test } from "./app";

const settings = (page: Parameters<typeof open>[0]) =>
  page.getByRole("button", { name: "Open settings" }).click();

test("exports notes, and lists an image that is not there", async ({ page }) => {
  await open(page);
  await page.evaluate(() =>
    window.harness.write("01-11-2026", {
      blocks: ["<h1>Title</h1>", '<div><img data-image-id="lost" alt="cat.jpg"></div>'],
    }),
  );
  await settings(page);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export as Markdown" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("ichinichi-export-2026-12-26.zip");
  const files = unzipSync(await readFile(await file.path()));
  expect(Object.keys(files).sort()).toEqual(["2026-11-01.md", "not-exported.txt"]);
  expect(strFromU8(files["2026-11-01.md"])).toBe("# Title\n\n<!-- image: lost -->");
  await expect(
    page.getByText("Image cat.jpg of Sunday, November 1, 2026: It is not on this device."),
  ).toBeVisible();
});

test("says when there is nothing to export", async ({ page }) => {
  await open(page);
  await settings(page);
  await page.getByRole("button", { name: "Export as Markdown" }).click();
  await expect(page.getByRole("button", { name: "No notes to export" })).toBeVisible();
});

test("opens privacy and about in place of the settings, and links to its version", async ({ page }) => {
  await open(page);
  for (const [button, title] of [
    ["Privacy Policy", "Privacy Policy"],
    ["About", "About Ichinichi"],
  ]) {
    await settings(page);
    await page.getByRole("button", { name: button }).click();
    await expect(page.getByRole("dialog", { name: "Settings" })).toBeHidden();
    await expect(page.getByRole("dialog", { name: title })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: title })).toBeHidden();
  }
  await settings(page);
  await expect(page.getByRole("link", { name: /^Version/ })).toHaveAttribute(
    "href",
    /^https:\/\/github\.com\/katspaugh\/ichinichi\/commit\/\w+$/,
  );
});
