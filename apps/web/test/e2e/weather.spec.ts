import { composer, expect, open, stored, test, TODAY, YESTERDAY } from "./app";

const settings = (page: Parameters<typeof open>[0]) =>
  page.getByRole("button", { name: "Open settings" }).click();
const savedWeather = (page: Parameters<typeof open>[0], day = TODAY) =>
  page.evaluate(async (on) => (await window.harness.read(on))?.weather ?? null, day);

test("today's note gets the weather once, and keeps it", async ({ page, context }) => {
  await open(page, `/?date=${TODAY}`);
  await expect(page.getByText("Berlin, 3–9°C 🌧️")).toBeVisible();
  // A look at the day does not make a note.
  expect(await page.evaluate((on) => window.harness.read(on), TODAY)).toBeNull();
  await composer(page).pressSequentially("rain");
  await stored(page, TODAY, "rain");
  await expect.poll(() => savedWeather(page)).toMatchObject({ city: "Berlin", temperatureHigh: 9 });
  // The editor did not write the weather itself. Typing on must not erase it.
  await composer(page).pressSequentially(" and wind");
  await stored(page, TODAY, "rain and wind");
  expect(await savedWeather(page)).toMatchObject({ city: "Berlin", temperatureHigh: 9 });

  await context.route("https://api.open-meteo.com/**", (route) => route.abort());
  await page.reload();
  await expect(page.getByText("Berlin, 3–9°C 🌧️")).toBeVisible();
  await composer(page).pressSequentially("more");
  await stored(page, TODAY, "more");
  expect(await savedWeather(page)).toMatchObject({ city: "Berlin", temperatureHigh: 9 });
});

test("an older day only shows the weather that it has", async ({ page }) => {
  await open(page);
  await page.evaluate((on) => window.harness.write(on, { blocks: ["<div>old</div>"] }), YESTERDAY);
  await open(page, `/?date=${YESTERDAY}`);
  await expect(page.getByText("old", { exact: true })).toBeVisible();
  await expect(page.getByText("°C 🌧️")).toHaveCount(0);
});

test("offline, nothing is in the way, and it is tried again", async ({ page, context }) => {
  let isOffline = true;
  // Falls back to the answer that every test gets.
  await context.route("https://api.open-meteo.com/**", (route) =>
    isOffline ? route.abort() : route.fallback(),
  );
  await open(page, `/?date=${TODAY}`);
  await composer(page).pressSequentially("dry");
  await stored(page, TODAY, "dry");
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(await savedWeather(page)).toBeNull();
  isOffline = false;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByText("Berlin, 3–9°C 🌧️")).toBeVisible();
  await expect.poll(() => savedWeather(page)).toMatchObject({ city: "Berlin" });
  await stored(page, TODAY, "dry");
});

test("the location is used only when asked for, and rounded", async ({ page, context }) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 37.98381, longitude: 23.727539 });
  const asked: string[] = [];
  page.on("request", (request) => asked.push(request.url()));
  await open(page, `/?date=${TODAY}`);
  await expect(page.getByText(/^Berlin, 3/)).toBeVisible();
  expect(asked.join()).not.toContain("37.9");
  expect(asked.join()).not.toContain("nominatim");

  await settings(page);
  await expect(page.getByText("Berlin, Germany")).toBeVisible();
  await page.getByRole("button", { name: "Use current location" }).click();
  await expect(page.getByText("Athens", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByText("Athens, 3–9°C 🌧️")).toBeVisible();
  expect(asked.join()).not.toMatch(/37\.98|23\.72/);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toMatch(/37\.98|23\.72/);
});

test("a refused location is only mentioned in the settings", async ({ page, context }) => {
  // Firefox would ask the user and wait. This refuses everything.
  await context.grantPermissions([]);
  await open(page, `/?date=${TODAY}`);
  await settings(page);
  await page.getByRole("button", { name: "Use current location" }).click();
  await expect(page.getByText("Your browser did not share your location.")).toBeVisible();
  await expect(page.getByText("Berlin, Germany")).toBeVisible();
});

test("the unit and the switch are kept, and off means no requests", async ({ page }) => {
  await open(page, `/?date=${TODAY}`);
  await settings(page);
  await page.getByRole("button", { name: "°F" }).click();
  await expect(page.getByText("Berlin, 3–9°F 🌧️")).toBeVisible();
  await page.getByRole("switch", { name: "Show weather" }).click();
  await expect(page.getByText("°F 🌧️")).toHaveCount(0);
  const asked: string[] = [];
  page.on("request", (request) => asked.push(request.url()));
  await page.reload();
  await settings(page);
  await expect(page.getByRole("switch", { name: "Show weather" })).not.toBeChecked();
  await expect(page.getByRole("button", { name: "°F" })).toHaveAttribute("aria-pressed", "true");
  expect(asked.join()).not.toContain("open-meteo");
});

test("a unit chosen offline reaches today's note after a reload", async ({ page, context }) => {
  await open(page, `/?date=${TODAY}`);
  await composer(page).pressSequentially("cold");
  await expect.poll(() => savedWeather(page)).toMatchObject({ unit: "C" });
  let isOffline = true;
  await context.route("https://api.open-meteo.com/**", (route) =>
    isOffline ? route.abort() : route.fallback(),
  );
  await settings(page);
  await page.getByRole("button", { name: "°F" }).click();
  await expect(page.getByRole("button", { name: "°F" })).toHaveAttribute("aria-pressed", "true");
  isOffline = false;
  await open(page, `/?date=${TODAY}`);
  await expect.poll(() => savedWeather(page)).toMatchObject({ unit: "F" });
});
