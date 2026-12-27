import type { Page } from "@playwright/test";
import { BUILT, composer, expect, open, test, TODAY } from "./app";
import { fakeDownload, isModelHost, MARK } from "./fakeActivityModel";

const agree = "Find activities in notes";

// There the tests would download the real one.
test.skip(({ browserName }) => browserName === "webkit", "A worker's requests are not caught");

/** Everything that leaves the page: requests, addresses, logs, and what the policy refused. */
async function listen(page: Page) {
  const asked: { url: string; body: string }[] = [];
  const logged: string[] = [];
  const refused: string[] = [];
  page.context().on("request", (request) =>
    asked.push({ url: request.url(), body: request.postData() ?? "" }),
  );
  page.on("console", (message) => {
    logged.push(message.text());
    // A worker tells of a refusal only here.
    if (/security.policy/i.test(message.text())) refused.push(message.text());
  });
  await page.exposeFunction("onRefused", (address: string) => refused.push(address));
  await page.addInitScript(() =>
    document.addEventListener("securitypolicyviolation", ({ blockedURI }) =>
      (window as unknown as { onRefused: (address: string) => void }).onRefused(blockedURI),
    ),
  );
  return { asked, logged, refused };
}

test("the model runs in the built app after consent, and nothing of a note leaves it", async ({
  page,
  context,
}) => {
  test.slow();
  const { asked, logged, refused } = await listen(page);
  await fakeDownload(context);
  await page.goto(`${BUILT}/?date=${TODAY}`);
  await composer(page).pressSequentially("+wordoftag");
  await page.keyboard.press("Enter");
  await page.keyboard.type(`${MARK} today`);
  await page.getByRole("button", { name: "Save entry" }).click();
  // The offline copy is complete now, and does not have the model's parts either.
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  const offline = await (await page.request.get(`${BUILT}/sw.js`)).text();
  expect(offline).toContain("assets/index-");
  // The worker of the account is needed offline.
  expect(offline).toContain("assets/derive.worker-");
  expect(offline).not.toMatch(/online-|\.wasm/);
  const isPart = (url: string) => isModelHost.test(url) || /\/assets\/online-|\.wasm/.test(url);
  expect(asked.filter(({ url }) => isPart(url))).toEqual([]);

  await page.getByRole("button", { name: "Open settings" }).click();
  await page.getByRole("switch", { name: agree }).click();
  // The runtime alone has 21 MB.
  await expect(page.getByText(/Up to date/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "trombone, 1 day" })).toBeVisible();
  await page.getByRole("button", { name: "wordoftag, 1 day" }).click();
  await page.getByRole("combobox").fill(MARK);
  await expect(page.getByText("1 note found")).toBeVisible();
  await page.getByRole("combobox").fill("wordofquery");
  await expect(page.getByText(/No notes found/)).toBeVisible();

  const models = asked.filter(({ url }) => isModelHost.test(url));
  expect(models.length).toBeGreaterThan(0);
  for (const { url } of models) expect(url).toContain("262ae02f29173eec1c250f90804dc7edc677dcff");
  const own = asked.filter(({ url }) => url.startsWith(`${BUILT}/assets/`));
  const wasm = own.filter(({ url }) => url.endsWith(".wasm"));
  expect(wasm.length).toBeGreaterThan(0);
  for (const { url } of wasm) expect(url).toContain("/assets/online-");
  expect(refused).toEqual([]);
  const kept = await page.evaluate(() => JSON.stringify({ ...localStorage }));
  expect(kept).toContain("ichinichi_sealed_v1:");
  expect(JSON.stringify([asked, logged, page.url(), kept])).not.toMatch(/wordof|trombone/);
});

test("a download that fails is told, and nothing of the note with it", async ({ page, context }) => {
  const { asked, logged, refused } = await listen(page);
  await context.route(isModelHost, (route) => route.fulfill({ status: 503 }));
  await page.goto(`${BUILT}/?date=${TODAY}`);
  await composer(page).pressSequentially(MARK);
  await page.getByRole("button", { name: "Save entry" }).click();
  await page.getByRole("button", { name: "Open settings" }).click();
  await page.getByRole("switch", { name: agree }).click();
  await expect(page.getByText(/The model could not be loaded/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  expect(refused).toEqual([]);
  expect(JSON.stringify([asked, logged])).not.toContain(MARK);
});

for (const isKept of [true, false]) {
  test(`consent is ${isKept ? "remembered" : "taken back"}`, async ({ page, context }) => {
    let models = 0;
    await context.route(isModelHost, (route) => {
      models++;
      return route.fulfill({ status: 503 });
    });
    await open(page);
    await page.evaluate(() => window.harness.write("01-12-2026", { blocks: ["<p>tea</p>"] }));
    const settings = page.getByRole("button", { name: "Open settings" });
    const consent = page.getByRole("switch", { name: agree });
    const failure = page.getByText(/The model could not be loaded/);
    await settings.click();
    await consent.click();
    await expect(failure).toBeVisible();
    if (!isKept) {
      await consent.click();
      await expect(failure).toBeHidden();
    }
    await page.reload();
    const before = models;
    await settings.click();
    await expect(consent).toBeChecked({ checked: isKept });
    await expect(failure).toBeVisible({ visible: isKept });
    // An edit is looked at three seconds later.
    await page.evaluate(() => window.harness.write("02-12-2026", { blocks: ["<p>milk</p>"] }));
    await page.clock.runFor(5000);
    expect(models > before).toBe(isKept);
  });
}
