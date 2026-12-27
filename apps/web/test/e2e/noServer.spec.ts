import { composer, entries, expect, NO_SERVER, test, TODAY } from "./app";

test("a build without a server keeps notes, and shows nothing of accounts or sync", async ({ page }) => {
  const elsewhere: string[] = [];
  page.on("request", (request) => {
    // The weather needs no server of ours.
    if (!/^(http:\/\/127\.0\.0\.1:5176|https:\/\/api\.open-meteo\.com)\//.test(request.url())) {
      elsewhere.push(request.url());
    }
  });
  await page.goto(`${NO_SERVER}/#date=${TODAY}`);
  await composer(page).pressSequentially("Only on this device");
  await page.reload();
  await expect(entries(page)).toHaveText("Only on this device");
  const accounts = /\b(sign (in|up|out)|sync(ed|ing)?|password|account|offline|connecting)\b/i;
  await expect(page.locator("header")).not.toHaveText(accounts);
  await page.getByRole("button", { name: "Open settings" }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings.getByRole("button", { name: "Dark" })).toBeVisible();
  for (const button of await settings.getByRole("button").allTextContents()) {
    expect(button).not.toMatch(accounts);
  }
  await expect(page.getByRole("dialog", { name: "Account" })).toHaveCount(0);
  expect(elsewhere).toEqual([]);
});
