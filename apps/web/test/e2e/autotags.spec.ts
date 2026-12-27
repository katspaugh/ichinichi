import { BUILT, composer, expect, open, test, TODAY } from "./app";

const agree = "Find activities in notes";
const isModelHost = /huggingface\.co|hf\.co/;

// There the tests would download the real one.
test.skip(({ browserName }) => browserName === "webkit", "A worker's requests are not caught");

test("the activity model is fetched only after consent, within the security policy", async ({
  page,
  context,
}) => {
  const asked: { url: string; body: string }[] = [];
  const logged: string[] = [];
  context.on("request", (request) =>
    asked.push({ url: request.url(), body: request.postData() ?? "" }),
  );
  page.on("console", (message) => logged.push(message.text()));
  // Never the real model: it is 90 MB.
  await context.route(isModelHost, (route) => route.fulfill({ status: 503 }));
  await page.goto(`${BUILT}/?date=${TODAY}`);
  await composer(page).pressSequentially("I went for a wordofnote run.");
  await page.getByRole("button", { name: "Save entry" }).click();
  // The offline copy is complete now, and does not have the model's parts either.
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  const offline = await (await page.request.get(`${BUILT}/sw.js`)).text();
  expect(offline).toContain("assets/index-");
  expect(offline).not.toMatch(/assets\/online-|\.wasm/);
  const isPart = ({ url }: { url: string }) =>
    isModelHost.test(url) || /activityWorker|\.wasm/.test(url);
  expect(asked.filter(isPart)).toEqual([]);

  await page.getByRole("button", { name: "Open settings" }).click();
  await page.getByRole("switch", { name: agree }).click();
  await expect(page.getByText(/The model could not be loaded/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  const worker = asked.filter(({ url }) => url.includes("activityWorker"));
  expect(worker[0].url).toMatch(/\/assets\/online-activityWorker-/);
  const models = asked.filter(({ url }) => isModelHost.test(url));
  expect(models.length).toBeGreaterThan(0);
  for (const { url } of models) expect(url).toContain("262ae02f29173eec1c250f90804dc7edc677dcff");
  expect(JSON.stringify(asked)).not.toContain("wordofnote");
  expect(logged.join("\n")).not.toMatch(/wordofnote|security policy/i);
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
