import type { Page } from "@playwright/test";
import { composer, entries, expect, open, stored, test, TODAY, YESTERDAY } from "./app";

const p = (text: string) => `<div>${text}</div>`;

/**
 * Reloads within a millisecond of the last key. Text that is not stored by then
 * must make the browser ask, and staying must let it be stored.
 */
async function reloadAtOnce(page: Page) {
  let wasAsked = false;
  page.once("dialog", (dialog) => {
    wasAsked = true;
    void dialog.dismiss();
  });
  await page.evaluate(() => {
    Object.assign(window, { isOldPage: true });
    location.reload();
  });
  const isNewPage = () => page.evaluate(() => !("isOldPage" in window)).catch(() => false);
  await expect.poll(async () => wasAsked || (await isNewPage())).toBe(true);
  if (wasAsked) {
    page.once("dialog", () => expect("asked again").toBe("saved while the user stayed"));
    await page.waitForTimeout(100);
    await page.reload();
  }
}

test("typing survives an immediate reload", async ({ page }) => {
  await open(page, `/?date=${TODAY}`);
  await composer(page).pressSequentially("Hello there");
  await reloadAtOnce(page);
  await expect(entries(page)).toHaveText("Hello there");
});

test("text of an older day survives an immediate reload", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  await page.getByRole("textbox", { name: "Note" }).pressSequentially("Late words");
  await reloadAtOnce(page);
  await expect(page.getByRole("textbox", { name: "Note" })).toHaveText("Late words");
});

test("a reload a moment after typing asks nothing and loses nothing", async ({ page }) => {
  let questions = 0;
  page.on("dialog", (dialog) => {
    questions++;
    void dialog.accept();
  });
  await open(page, `/?date=${TODAY}`);
  await composer(page).pressSequentially("Hello there", { delay: 20 });
  await page.waitForTimeout(100);
  await page.reload();
  await expect(entries(page)).toHaveText("Hello there");
  expect(questions).toBe(0);
});

test("finishes an entry, empties the box, and lists the newest first", async ({ page }) => {
  await open(page, `/?date=${TODAY}`);
  await composer(page).pressSequentially("first");
  await composer(page).press("ControlOrMeta+Enter");
  await expect(composer(page)).toHaveText("");
  await page.clock.fastForward(60_000);
  await composer(page).pressSequentially("second");
  await page.getByRole("button", { name: "Save entry" }).click();
  await expect(entries(page)).toHaveText(["second", "first"]);
  await expect(page.getByText("12:01 PM")).toBeVisible();
});

test("a lone Backspace removes an emptied entry", async ({ page }) => {
  await open(page, `/?date=${TODAY}`);
  for (const text of ["one", "two"]) {
    await composer(page).pressSequentially(text);
    await composer(page).press("ControlOrMeta+Enter");
    await expect(entries(page).first()).toHaveText(text);
    await page.clock.fastForward(1000);
  }
  const newest = entries(page).first();
  await newest.press("ControlOrMeta+a");
  await newest.press("Backspace");
  await newest.press("Backspace");
  await expect(entries(page)).toHaveText(["one"]);
  await expect(entries(page)).toBeFocused();
});

test("clearing a note removes its mark in the calendar", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  const text = page.getByRole("textbox", { name: "Note" });
  const marked = page.getByRole("button", { name: /December 25, 2026, has note/ });
  await text.pressSequentially("soon gone");
  await expect(marked).toBeVisible();
  await text.press("ControlOrMeta+a");
  await text.press("Backspace");
  await expect(marked).toHaveCount(0);
  await page.goto("/?year=2026");
  await expect(page.getByRole("button", { name: "Friday, December 25, 2026" })).toBeVisible();
  await expect(marked).toHaveCount(0);
});

test("editing text keeps the weather", async ({ page }) => {
  await open(page);
  const weather = { icon: "sun", temperatureHigh: 9, temperatureLow: 1, unit: "C", city: "X" } as const;
  await page.evaluate(
    ([day, sky]) => window.harness.write(day, { blocks: ["<div>dry</div>"], weather: sky }),
    [YESTERDAY, weather] as const,
  );
  await page.goto(`/?date=${YESTERDAY}`);
  const text = page.getByRole("textbox", { name: "Note" });
  await expect(text).toHaveText("dry");
  await text.press("ControlOrMeta+End");
  await text.pressSequentially(" and cold");
  await stored(page, YESTERDAY, "dry and cold");
  expect((await page.evaluate((day) => window.harness.read(day), YESTERDAY))?.weather).toEqual(weather);
});

test("a change from another device keeps the caret and both texts", async ({ page }) => {
  await open(page);
  await page.evaluate(
    ([day, blocks]) => window.harness.write(day, { blocks: [...blocks] }),
    [YESTERDAY, [p("top"), p("mine"), p("bottom")]] as const,
  );
  await page.goto(`/?date=${YESTERDAY}`);
  const text = page.getByRole("textbox", { name: "Note" });
  await text.getByText("mine").click();
  await text.press("End");
  await page.keyboard.type(" is", { delay: 10 });
  const elsewhere = page.evaluate(
    (day) =>
      window.harness.writeElsewhere(day, (blocks) => [
        "<div>theirs</div>",
        ...blocks.map((block) => block.replace("bottom", "bottom, changed")),
      ]),
    YESTERDAY,
  );
  await page.keyboard.type(" still being typed", { delay: 25 });
  await elsewhere;
  await expect(text).toContainText("bottom, changed");
  await page.keyboard.type("!");
  await expect(text.locator("> div")).toHaveText([
    "theirs",
    "top",
    "mine is still being typed!",
    "bottom, changed",
  ]);
  await stored(page, YESTERDAY, "mine is still being typed!");
});

test("two tabs on one day end up with the same text", async ({ page, context }) => {
  await open(page, `/?date=${YESTERDAY}`);
  await page.getByRole("textbox", { name: "Note" }).pressSequentially("from one");
  await stored(page, YESTERDAY, "from one");
  const other = await context.newPage();
  await other.clock.install({ time: new Date("2026-12-26T12:00:00+01:00") });
  await open(other, `/?date=${YESTERDAY}`);
  const text = other.getByRole("textbox", { name: "Note" });
  await expect(text).toHaveText("from one");
  await text.press("ControlOrMeta+End");
  await text.press("Enter");
  await text.pressSequentially("from two");
  await expect(page.getByRole("textbox", { name: "Note" }).locator("> div")).toHaveText([
    "from one",
    "from two",
  ]);
});

test("a tab that slept through a change shows it when it is looked at again", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  const text = page.getByRole("textbox", { name: "Note" });
  await text.pressSequentially("before");
  await stored(page, YESTERDAY, "before");
  // Another tab changes the note and the calendar, and this one does not hear of it.
  await page.evaluate(async ([changed, added]) => {
    const { read, write } = window.harness;
    window.harness.setDeaf(true);
    await write(changed, { blocks: ["<div>after</div>"] });
    await write(added, { blocks: ["<div>new</div>"] });
    await read(added);
    window.harness.setDeaf(false);
  }, [YESTERDAY, "20-12-2026"] as const);
  await expect(text).toHaveText("before");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(text).toHaveText("after");
  await expect(page.getByRole("button", { name: /December 20, 2026, has note/ })).toBeVisible();
});

test("at midnight the day moves on, after the entry is finished", async ({ page }) => {
  await open(page, `/?date=${TODAY}`);
  await composer(page).pressSequentially("nearly tomorrow");
  await stored(page, TODAY, "nearly tomorrow");
  await page.clock.fastForward("12:00:30");
  // Ten idle minutes passed too, so the entry is finished and the day is yesterday.
  await expect(page.getByRole("textbox", { name: "Note" })).toContainText("nearly tomorrow");
  const tomorrow = page.getByRole("button", { name: /December 27, 2026/ });
  await expect(tomorrow).toHaveAttribute("aria-current", "date");
  await tomorrow.click();
  await expect(composer(page)).toBeFocused();
  await page.goBack();
  await page.clock.fastForward("24:00:00");
  await expect(page.getByText("Read only")).toBeVisible();
  await expect(page.getByText("nearly tomorrow")).toBeVisible();
});

test("midnight does not interrupt a sentence", async ({ page }) => {
  await open(page, `/?date=${TODAY}`);
  await composer(page).pressSequentially("first");
  await composer(page).press("ControlOrMeta+Enter");
  await entries(page).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" before");
  await page.clock.setSystemTime(new Date("2026-12-27T00:00:05+01:00"));
  await expect(page.getByRole("button", { name: /December 27, 2026/ })).toHaveAttribute(
    "aria-current",
    "date",
  );
  await page.keyboard.type(" after");
  await stored(page, TODAY, "first before after");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("textbox", { name: "Note" })).toContainText("first before after");
});

test("a save that fails after the day was left is shown on every screen", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  await page.evaluate(() => window.harness.setFull(true));
  await page.getByRole("textbox", { name: "Note" }).pressSequentially("precious");
  await expect(page.getByRole("alert")).toContainText("Not saved");
  await page.getByRole("button", { name: "Go to year view" }).click();
  const message = page.getByRole("alert");
  await expect(message).toContainText("Friday, December 25, 2026 is not saved");
  await message.getByRole("button", { name: "Show" }).click();
  await expect(page.getByRole("textbox", { name: "Note" })).toHaveText("precious");
  await page.evaluate(() => window.harness.setFull(false));
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await stored(page, YESTERDAY, "precious");
});

test("keys: n goes to the box, Shift+Enter breaks a line, Escape leaves an entry", async ({ page }) => {
  await open(page, `/?date=${TODAY}`);
  await expect(composer(page)).toBeFocused();
  await composer(page).blur();
  await page.keyboard.press("n");
  await expect(composer(page)).toBeFocused();
  await page.keyboard.type("one");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("two ");
  await page.keyboard.press("ControlOrMeta+b");
  await page.keyboard.type("bold");
  await page.keyboard.press("ControlOrMeta+b");
  await page.keyboard.press("ControlOrMeta+i");
  await page.keyboard.type("slanted");
  await page.keyboard.press("ControlOrMeta+i");
  await page.keyboard.press("ControlOrMeta+u");
  await page.keyboard.type("lined");
  await stored(page, TODAY, "<div>one\ntwo <b>bold</b><i>slanted</i><u>lined</u></div>");
  await page.keyboard.press("ControlOrMeta+Enter");
  await entries(page).click();
  await expect(entries(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(entries(page)).not.toBeFocused();
  await expect(entries(page)).toContainText("bold");
});

test("hostile HTML in a stored note does not run", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await open(page);
  await page.evaluate(
    ([one, two]) => {
      const attack =
        `<div>safe text<img src="https://evil.example/x.png" onerror="window.hacked=1">` +
        `<script>window.hacked=1</script><iframe srcdoc="<script>parent.hacked=1</script>"></iframe>` +
        `<a href="javascript:window.hacked=1">link</a><svg onload="window.hacked=1"></svg></div>`;
      return Promise.all(
        [one, two].map((day) => window.harness.write(day, { blocks: [attack, attack] })),
      );
    },
    [TODAY, "01-10-2026"] as const,
  );
  for (const day of [TODAY, "01-10-2026"]) {
    await page.goto(`/?date=${day}`);
    await expect(page.getByText("safe text").first()).toBeVisible();
    const link = page.getByText("link", { exact: true }).first();
    await link.click();
    expect(await link.getAttribute("href")).toBeNull();
    expect(await page.evaluate(() => "hacked" in window)).toBe(false);
  }
  expect(requests.filter((url) => url.includes("evil.example"))).toEqual([]);
});

test("pasted HTML is cleaned", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  const text = page.getByRole("textbox", { name: "Note" });
  await text.focus();
  await text.evaluate((element) => {
    const data = new DataTransfer();
    data.setData("text/html", `<b style="color:red" onclick="x()">bold</b><img src="https://evil.example/y.png">`);
    element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(text.locator("b")).toHaveText("bold");
  await expect(text.locator("img")).toHaveCount(0);
  await stored(page, YESTERDAY, "<b>bold</b>");
});

test("HTML dragged in from another page is cleaned before it is shown", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await open(page, `/?date=${YESTERDAY}`);
  await page.evaluate(() => {
    const other = document.createElement("iframe");
    other.style.cssText = "position:fixed;top:0;left:0;width:200px;height:60px;z-index:9999";
    other.srcdoc = `<p id="source" draggable="true">drag me</p><script>
      document.getElementById("source").ondragstart = (event) => event.dataTransfer.setData("text/html",
        '<b style="color:red">dragged</b><img src="https://evil.example/z.png" onerror="parent.hacked=1">');
    </script>`;
    document.body.append(other);
  });
  // An earlier drag within the page whose end was never reported, as when its source is gone.
  await page.evaluate(() =>
    document.body.dispatchEvent(
      new DragEvent("dragstart", { bubbles: true, dataTransfer: new DataTransfer() }),
    ),
  );
  const text = page.getByRole("textbox", { name: "Note" });
  await page.frameLocator("iframe").locator("#source").dragTo(text);
  await expect(text.locator("b")).toHaveText("dragged");
  await expect(text.locator("img")).toHaveCount(0);
  await stored(page, YESTERDAY, "<b>dragged</b>");
  expect(await page.evaluate(() => "hacked" in window)).toBe(false);
  expect(requests.filter((url) => url.includes("evil.example"))).toEqual([]);
});

test("a word dragged within a note moves", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  const text = page.getByRole("textbox", { name: "Note" });
  await text.pressSequentially("moved stays");
  const place = (at: number) =>
    text.evaluate((element, offset) => {
      const range = document.createRange();
      const words = document.createTreeWalker(element, NodeFilter.SHOW_TEXT).nextNode() as Text;
      range.setStart(words, offset);
      const { x, y, height } = range.getBoundingClientRect();
      return { x, y: y + height / 2 };
    }, at);
  const [from, to] = [await place(2), await place(11)];
  await page.mouse.dblclick(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x - 20, to.y, { steps: 5 });
  await page.mouse.move(to.x + 1, to.y, { steps: 5 });
  await page.mouse.up();
  await expect(text).toHaveText(/^\s*stays\s*moved\s*$/);
  await stored(page, YESTERDAY, "stays");
});
