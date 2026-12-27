import { expect, test as base, type Page } from "@playwright/test";

/** Noon on a Saturday, so that no test runs over midnight by accident. */
export const NOW = new Date("2026-12-26T12:00:00+01:00");
/** Where the built app is served. It has no harness. */
export const BUILT = "http://127.0.0.1:5175";
export const TODAY = "26-12-2026";
export const YESTERDAY = "25-12-2026";

export const composer = (page: Page) => page.getByRole("textbox", { name: "New entry" });
export const entries = (page: Page) => page.getByRole("textbox", { name: /^Entry/ });

export async function open(page: Page, address = "/") {
  await page.goto(address);
  await page.waitForFunction(() => "harness" in window);
}

/** Waits until a day's stored text contains `text`. */
export const stored = (page: Page, day: string, text: string) =>
  // Not `waitForFunction`: it takes the promise of an async function for a success.
  expect
    .poll(() => page.evaluate(async (on) => (await window.harness.read(on))?.blocks.join(""), day))
    .toContain(text);

/** A page whose clock runs from NOW, where the introduction was already seen. */
export const test = base.extend({
  page: async ({ page }, provide) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.clock.install({ time: NOW });
    await page.addInitScript(() => localStorage.setItem("dailynote_intro_seen_v1", "1"));
    await provide(page);
    if (errors.length) throw new Error(`Errors on the page:\n${errors.join("\n")}`);
  },
});
export { expect };
