import { execSync } from "node:child_process";
import { BUILT, composer, entries, expect, TODAY } from "./app";
import { test } from "./stoppable";

const NO_WORKER = "Without a service worker, see playwright.config.ts";

/** Everything in the app's databases, and in `localStorage`, as text. */
const everythingStored = async () => {
  const answer = <A>(request: IDBRequest<A>) =>
    new Promise<A>((resolve) => (request.onsuccess = () => resolve(request.result)));
  const show = (_: string, value: unknown) =>
    value instanceof Uint8Array ? new TextDecoder("latin1").decode(value) : value;
  const found: unknown[] = [{ ...localStorage }];
  for (const { name } of await indexedDB.databases()) {
    const database = await answer(indexedDB.open(name as string));
    for (const store of database.objectStoreNames) {
      found.push(await answer(database.transaction(store).objectStore(store).getAll()));
    }
    database.close();
  }
  return JSON.stringify(found, show);
};

test("the built app stores notes, but nothing of them in the clear", async ({ page }) => {
  await page.goto(`${BUILT}/?date=${TODAY}`);
  await composer(page).pressSequentially("precious");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Insert image" }).click();
  // Small enough to be stored as it is.
  const png =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC";
  const buffer = Buffer.concat([Buffer.from(png, "base64"), Buffer.from("precious pixels")]);
  await (await chooser).setFiles({ name: "precious.png", mimeType: "image/png", buffer });
  await expect(composer(page).locator("img[data-state=Picture]")).toHaveCount(1);
  await page.reload();
  await expect(entries(page)).toHaveText("precious");
  await expect(entries(page).locator("img[data-state=Picture]")).toHaveCount(1);
  const stored = await page.evaluate(everythingStored);
  // The day's name is not in the clear either.
  expect(stored).toContain("wrappedKey");
  expect(stored).toContain("ciphertext");
  expect(stored).not.toContain("precious");
  expect(stored).not.toContain(TODAY);
});

test("the built app opens and stores notes offline, within its security policy", async ({
  page,
  context,
  server,
  browserName,
}) => {
  test.skip(browserName === "webkit", NO_WORKER);
  const refused: string[] = [];
  page.on("console", (message) => {
    if (/security policy/i.test(message.text())) refused.push(message.text());
  });
  const reply = await page.goto(`${server.address}/?date=${TODAY}`);
  expect(reply?.headers()["content-security-policy"]).toContain("default-src 'self'");
  await composer(page).pressSequentially("+run");
  await page.keyboard.press("Enter");
  await page.keyboard.type("online");
  const colour = composer(page).locator("[data-section-type]");
  await expect(colour).toHaveCSS("--section-hue", "225");
  // An icon comes with the app. The tests let no request leave this computer.
  await page.keyboard.type(" www.youtube.com/x ");
  const link = page.locator("[contenteditable] a");
  const icon = () => link.evaluate((one) => getComputedStyle(one, "::before").backgroundImage);
  await expect(link).toHaveAttribute("data-favicon", "youtube");
  expect(await icon()).toContain("data:image/svg+xml");
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await server.stop();
  // Firefox would refuse the reload, although the service worker can answer it.
  if (browserName !== "firefox") await context.setOffline(true);
  await page.reload();
  await expect(entries(page)).toHaveText(/^\+runonline www\.youtube\.com\/x\s*$/);
  await expect(link).toHaveAttribute("target", "_blank");
  expect(await icon()).toContain("data:image/svg+xml");
  await composer(page).pressSequentially("offline");
  await page.reload();
  await expect(page.getByText("offline")).toHaveCount(1);
  expect(refused).toEqual([]);
});

test("the built app may ask for the location, once the user wants that", async ({ page, context }) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 37.98381, longitude: 23.727539 });
  await page.goto(`${BUILT}/?date=${TODAY}`);
  await page.getByRole("button", { name: "Open settings" }).click();
  await page.getByRole("button", { name: "Use current location" }).click();
  await expect(page.getByText("Athens", { exact: true })).toBeVisible();
});

test("the built app gets the weather behind its service worker", async ({ page, browserName }) => {
  test.skip(browserName === "webkit", NO_WORKER);
  await page.goto(`${BUILT}/?date=${TODAY}`);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload();
  expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
  await page.getByRole("button", { name: "Open settings" }).click();
  await page.getByRole("button", { name: "°F" }).click();
  await expect(page.getByText("Berlin, 3–9°F 🌧️")).toBeVisible();
});

/** The commit that the tests run on, or null in a copy without git. */
const commit = (() => {
  try {
    return execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
  } catch {
    return null;
  }
})();

test("the built app links to the commit that it was built from", async ({ page }) => {
  await page.goto(BUILT);
  await page.getByRole("button", { name: "Open settings" }).click();
  const link = page.getByRole("link", { name: /^Version/ });
  if (commit) {
    const address = `https://github.com/katspaugh/ichinichi/commit/${commit}`;
    await expect(link).toHaveAttribute("href", address);
  } else {
    await expect(page.getByText("unknown")).toBeVisible();
    await expect(link).toHaveCount(0);
  }
});
