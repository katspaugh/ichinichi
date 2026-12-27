import type { Page } from "@playwright/test";
import { composer, entries, expect, open, stored, test, TODAY, YESTERDAY } from "./app";

const p = (text: string) => `<div>${text}</div>`;

/** Reloads in the same moment, without waiting for anything. */
const reloadAtOnce = async (page: Page) => {
  await Promise.all([page.waitForEvent("load"), page.evaluate(() => location.reload())]);
  await page.waitForFunction(() => "harness" in window);
};
/** What is left on the device outside the journal. */
const leftovers = (page: Page) =>
  page.evaluate(() =>
    Object.entries(localStorage).filter(([key]) => key.startsWith("ichinichi_unsaved")),
  );

for (const [name, day] of [["today", TODAY], ["an older day", YESTERDAY]] as const) {
  test(`typing survives an immediate reload: ${name}`, async ({ page }) => {
    page.on("dialog", () => {
      throw new Error("The browser asked before leaving");
    });
    await open(page, `/?date=${day}`);
    const text = "every last letter of this";
    await page.getByRole("textbox").first().pressSequentially(text);
    await reloadAtOnce(page);
    await stored(page, day, text);
    await expect(page.getByText(text)).toHaveCount(1);
    await expect.poll(() => leftovers(page)).toEqual([]);
  });
}

test("typing survives a phone that ends the hidden app, and is not left in the clear", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  await page.evaluate(() => window.harness.setFull(true));
  await page.getByRole("textbox", { name: "Note" }).pressSequentially("precious");
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  const left = await leftovers(page);
  expect(left).toHaveLength(1);
  expect(JSON.stringify(left)).not.toContain("precious");
  // Another tab must not take over what a living one still holds.
  const next = await page.context().newPage();
  await open(next, `/?date=${YESTERDAY}`);
  await next.waitForTimeout(300);
  expect(await leftovers(next)).toHaveLength(1);
  await page.close();
  await stored(next, YESTERDAY, "precious");
  await expect(next.getByRole("textbox", { name: "Note" })).toHaveText("precious");
});

test("the browser asks before closing when the last words can be kept nowhere", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  await page.evaluate(() => {
    window.harness.setFull(true);
    Storage.prototype.setItem = () => {
      throw new DOMException("full", "QuotaExceededError");
    };
  });
  await page.getByRole("textbox", { name: "Note" }).pressSequentially("x");
  const asked = page.waitForEvent("dialog");
  await page.evaluate(() => void setTimeout(() => location.reload()));
  const dialog = await asked;
  expect(dialog.type()).toBe("beforeunload");
  await dialog.dismiss();
  await expect(page.getByRole("textbox", { name: "Note" })).toHaveText("x");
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
    // It stays deaf: the app may still have to take these changes from its queue.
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

test("today has the newest entry on top, and a past day the oldest", async ({ page }) => {
  await open(page, "/");
  const past = "20-11-2026";
  for (const [day, date] of [[TODAY, "2026-12-26"], [past, "2026-11-20"]]) {
    const at = (hour: string, text: string) => [
      `<hr data-timestamp="${date}T${hour}:00:00.000Z" data-label="${hour}:00" contenteditable="false">`,
      p(text),
    ];
    await page.evaluate(
      ([on, blocks]) => window.harness.write(on, { blocks }),
      [day, [...at("08", "early"), ...at("09", "later")]] as const,
    );
  }
  await open(page, `/?date=${TODAY}`);
  await expect(entries(page)).toHaveText(["later", "early"]);
  await open(page, `/?date=${past}`);
  await expect(page.getByText("Read only")).toBeVisible();
  await expect(page.getByText(/^(early|later)$/)).toHaveText(["early", "later"]);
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
  const refused = () => page.evaluate(() => window.harness.refused());
  const before = await refused();
  await message.getByRole("button", { name: "Show" }).click();
  await expect(page.getByRole("textbox", { name: "Note" })).toHaveText("precious");
  // Opening the day tries again by itself. Only the button may find the space.
  await expect.poll(refused).toBeGreaterThan(before);
  await page.evaluate(() => window.harness.setFull(false));
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await stored(page, YESTERDAY, "precious");
});

test("a mark that was switched off stays off when another begins", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  const text = page.getByRole("textbox", { name: "Note" });
  await text.click();
  const type = async (...steps: string[]) => {
    for (const step of steps) {
      if (step.startsWith("^")) await page.keyboard.press(`ControlOrMeta+${step.slice(1)}`);
      else await page.keyboard.type(step);
    }
  };
  await type("a ", "^b", "bold", "^b", "^i", "slanted", "^i", "^b", "again", "^b", " end");
  const line = "<div>a <b>bold</b><i>slanted</i><b>again</b> end</div>";
  await stored(page, YESTERDAY, line);
  await type("^u", "under", "^u", "^Shift+x", "struck", "^Shift+x", " none");
  const more = "<u>under</u><strike>struck</strike> none</div>";
  await stored(page, YESTERDAY, line.replace("</div>", more));
});

test("a mark that was switched off does not come back elsewhere", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  await page.getByRole("textbox", { name: "Note" }).click();
  const press = async (...keys: string[]) => {
    for (const key of keys) await page.keyboard.press(key);
  };
  await press("ControlOrMeta+b");
  await page.keyboard.type("bold");
  await press("ControlOrMeta+b");
  await page.keyboard.type(" plain");
  // The keys are forgotten when the caret moves on, here into the bold text.
  await press("ControlOrMeta+b", "ControlOrMeta+i", "Home", "ArrowRight", "ArrowRight");
  await page.keyboard.type("<&");
  await stored(page, YESTERDAY, "<b>bo&lt;&amp;ld</b> plain");
  // In the middle of a mark.
  await press("ControlOrMeta+b", "ControlOrMeta+i");
  await page.keyboard.type("<&");
  await stored(page, YESTERDAY, "<b>bo&lt;&amp;</b><i>&lt;&amp;</i><b>ld</b> plain");
});

test("undoing text with one mark after another shows no mark that was off", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  const text = page.getByRole("textbox", { name: "Note" });
  await text.click();
  for (const step of ["a ", "^b", "bold", "^b", "^i", "slanted"]) {
    if (step.startsWith("^")) await page.keyboard.press(`ControlOrMeta+${step.slice(1)}`);
    else await page.keyboard.type(step);
  }
  await expect(text.locator("i")).toHaveText("slanted");
  for (let undone = 0; undone < 5; undone++) {
    await expect(text.locator("b i, i b")).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+z");
  }
  await expect(text.locator("b, i")).toHaveCount(0);
});

test("undo empties a new note, and redo brings the text back", async ({ page, browserName }) => {
  test.skip(browserName === "webkit", "Its redo adds an empty line, see beginLine");
  await open(page, `/?date=${YESTERDAY}`);
  const text = page.getByRole("textbox", { name: "Note" });
  await text.click();
  await page.keyboard.type("a ");
  await page.keyboard.press("ControlOrMeta+b");
  await page.keyboard.type("bold");
  // Browsers divide typed text into steps of their own.
  for (let step = 0; step < 6; step++) await page.keyboard.press("ControlOrMeta+z");
  await expect(text).toHaveText("");
  await expect(text).toHaveAttribute("data-empty");
  for (let step = 0; step < 6; step++) await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(text.locator("b")).toHaveText("bold");
  await stored(page, YESTERDAY, "<div>a <b>bold</b></div>");
});

test("a line break looks the same, whichever browser wrote it", async ({ page }) => {
  await open(page, `/?date=${TODAY}`);
  await page.evaluate(
    (day) =>
      window.harness.write(day, {
        blocks: ["<div>one line</div><div>one<br>two</div><div>one\ntwo</div>"],
      }),
    YESTERDAY,
  );
  await open(page, `/?date=${YESTERDAY}`);
  const lines = page.getByRole("textbox", { name: "Note" }).locator("div", { hasText: "one" });
  await expect(lines).toHaveCount(3);
  const [single, ...double] = await lines.evaluateAll((all) =>
    all.map((line) => line.getBoundingClientRect().height),
  );
  expect(double).toEqual([2 * single, 2 * single]);
});

test("keys: n goes to the box, Shift+Enter breaks a line, Escape leaves an entry", async ({
  page,
  browserName,
}) => {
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
  // Both look the same, see above.
  const lineBreak = browserName === "firefox" ? "<br>" : "\n";
  await stored(
    page,
    TODAY,
    `<div>one${lineBreak}two <b>bold</b><i>slanted</i><u>lined</u></div>`,
  );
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

test("pasted HTML is cleaned", async ({ page, browserName }) => {
  const html = '<b style="color:red" onclick="x()">bold</b><img src="https://evil.example/y.png">';
  const requests: string[] = [];
  await open(page, `/?date=${YESTERDAY}`);
  page.on("request", (request) => requests.push(request.url()));
  const text = page.getByRole("textbox", { name: "Note" });
  if (browserName === "webkit") {
    // Its clipboard is always empty for a page in Playwright, so nothing is really copied.
    await text.click();
    const isLeftToBrowser = await text.evaluate((element, copied) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/html", copied);
      const paste = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(paste, "clipboardData", { value: clipboardData });
      return element.dispatchEvent(paste);
    }, html);
    // It would insert the HTML as it is.
    expect(isLeftToBrowser).toBe(false);
  } else {
    await page.evaluate((copied) => {
      const other = document.createElement("iframe");
      other.style.cssText = "position:fixed;top:0;left:0;width:200px;height:60px;z-index:9999";
      other.srcdoc = `<body><script>document.oncopy = (event) => {
        event.preventDefault();
        event.clipboardData.setData("text/html", ${JSON.stringify(copied)});
      }</script><p>copy me</p>`;
      document.body.append(other);
    }, html);
    await page.frameLocator("iframe").getByText("copy me").dblclick();
    await page.keyboard.press("ControlOrMeta+c");
    await text.click();
    await page.keyboard.press("ControlOrMeta+v");
  }
  await expect(text.locator("b")).toHaveText("bold");
  await expect(text.locator("img")).toHaveCount(0);
  await stored(page, YESTERDAY, "<b>bold</b>");
  expect(requests.filter((url) => url.includes("evil.example"))).toEqual([]);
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

test("keeps the text on screen when a newer version took over the storage", async ({ page }) => {
  await open(page, `/?date=${TODAY}`);
  await page.evaluate(async () => {
    const all = await indexedDB.databases();
    const journal = all.find(({ name }) => name?.startsWith("sealed-journal/journal-"));
    if (!journal?.name) throw new Error("No journal");
    const request = indexedDB.open(journal.name, 99);
    await new Promise((resolve) => (request.onsuccess = resolve));
  });
  await composer(page).pressSequentially("still here");
  await expect(page.getByText(/newer version of the app/)).toBeVisible();
  await expect(composer(page)).toHaveText("still here");
});

test("a feature begins a section, and typing goes on in it", async ({ page }) => {
  await open(page, `/?date=${TODAY}`);
  await composer(page).pressSequentially("first");
  await page.getByRole("button", { name: "Open settings" }).focus();
  await page.evaluate(() =>
    window.harness.addToNewEntry([
      '<div data-section-type="run">+run</div>',
      "<div><br></div>",
    ]),
  );
  await page.keyboard.type("5 km");
  await stored(page, TODAY, '<div>first</div><div data-section-type="run">+run</div><div>5 km</div>');
});
