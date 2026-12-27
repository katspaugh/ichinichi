import { expect, test as base, type BrowserContext, type Page } from "@playwright/test";

/** Noon on a Saturday, so that no test runs over midnight by accident. */
export const NOW = new Date("2026-12-26T12:00:00+01:00");
/** Where the built app is served. It has no harness. */
export const BUILT = "http://127.0.0.1:5175";
/** The same, built without the settings of a server. */
export const NO_SERVER = "http://127.0.0.1:5176";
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

/** Lets no request leave this computer, and answers in place of the weather services. */
export const stayLocal = async (context: BrowserContext, onEscape: (address: string) => void) => {
  await context.route(
    // A blob is in the memory of the page. WebKit asks for it like for any other address.
    ({ hostname, protocol }) => hostname !== "127.0.0.1" && protocol !== "blob:",
    (route) => {
      onEscape(route.request().url());
      return route.abort();
    },
  );
  // The route that was added last is asked first.
  await Promise.all([
    context.route("https://api.open-meteo.com/**", (route) => {
      const day = new URL(route.request().url()).searchParams.get("start_date");
      const daily = {
        time: [day],
        temperature_2m_max: [8.6],
        temperature_2m_min: [3.2],
        weather_code: [61],
      };
      return route.fulfill({ json: { daily } });
    }),
    context.route("https://nominatim.openstreetmap.org/**", (route) =>
      route.fulfill({ json: { address: { city: "Athens", country_code: "gr" } } }),
    ),
  ]);
};

/**
 * A page whose clock runs from NOW. Unless a test sets `introduces` or `offersOldNotes`, the
 * introduction was already seen there, and the offer to copy old notes was answered.
 */
export const test = base.extend<{ introduces: boolean; offersOldNotes: boolean }>({
  introduces: [false, { option: true }],
  offersOldNotes: [false, { option: true }],
  page: async ({ page, introduces, offersOldNotes }, provide) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    await stayLocal(page.context(), (address) => errors.push(`A request to ${address}`));
    await page.clock.install({ time: NOW });
    if (!introduces) {
      await page.addInitScript(() => localStorage.setItem("dailynote_intro_seen_v1", "1"));
    }
    if (!offersOldNotes) {
      await page.addInitScript(() => localStorage.setItem("ichinichi_import_settled_v1", "1"));
    }
    await provide(page);
    if (errors.length) throw new Error(`Errors on the page:\n${errors.join("\n")}`);
  },
});
export { expect };
