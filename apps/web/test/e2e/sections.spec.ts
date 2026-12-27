import type { Page } from "@playwright/test";
import { composer, entries, expect, open, stored, test, TODAY, YESTERDAY } from "./app";

const noteOf = (page: Page) => page.getByRole("textbox", { name: "Note" });

test("+name and Enter begin a section in the first entry of a day", async ({ page }) => {
  await open(page, `/?date=${TODAY}`);
  await composer(page).pressSequentially("+trumpet");
  await page.keyboard.press("Enter");
  await page.keyboard.type("scales");
  await expect(composer(page).locator('[data-section-type="trumpet"]')).toHaveText("+trumpet");
  await stored(page, TODAY, '<div data-section-type="trumpet">+trumpet</div><div>scales</div>');
  // Finished, it can be edited in place in the same way.
  await page.keyboard.press("ControlOrMeta+Enter");
  await entries(page).getByText("scales").click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("+run");
  await page.keyboard.press("Enter");
  await page.keyboard.type("5 km");
  await stored(page, TODAY, '<div>scales</div><div data-section-type="run">+run</div><div>5 km</div>');
});

test("a section keeps its colour, which is not part of the note", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  await noteOf(page).pressSequentially("+run");
  await page.keyboard.press("Enter");
  await page.keyboard.type("a");
  await page.keyboard.press("Enter");
  await page.keyboard.type("+yoga");
  await page.keyboard.press("Enter");
  await page.keyboard.type("b");
  await stored(page, YESTERDAY, "<div>b</div>");
  // Not the colours themselves: the theme lets those change slowly.
  const hues = () =>
    noteOf(page).evaluate((note) =>
      [...note.children].map((line) => getComputedStyle(line).getPropertyValue("--section-hue")),
    );
  // As in the current app, src/utils/sectionTypes.ts.
  expect(await hues()).toEqual(["225", "225", "180", "180"]);
  await page.reload();
  await expect(noteOf(page)).toContainText("+yoga");
  expect(await hues()).toEqual(["225", "225", "180", "180"]);
  const note = await page.evaluate((day) => window.harness.read(day), YESTERDAY);
  expect(note?.blocks.join("")).toBe(
    '<div data-section-type="run">+run</div><div>a</div><div data-section-type="yoga">+yoga</div><div>b</div>',
  );
});

test("a header follows its name, and is plain without one", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  await noteOf(page).pressSequentially("+run");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("End");
  await page.keyboard.type("ning");
  await stored(page, YESTERDAY, '<div data-section-type="running">+running</div>');
  await page.keyboard.type(" today");
  await stored(page, YESTERDAY, "<div>+running today</div>");
});

test("Enter after a header makes one new line, not a second header", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  await noteOf(page).pressSequentially("+run");
  await page.keyboard.press("Enter");
  await page.keyboard.type("a");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("b");
  await stored(page, YESTERDAY, '<div data-section-type="run">+run</div><div>b</div><div>a</div>');
});

test("Enter elsewhere, and in other text with a plus, is just Enter", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  await noteOf(page).pressSequentially("a +run");
  await page.keyboard.press("Enter");
  await page.keyboard.type("+Run");
  await page.keyboard.press("Enter");
  await page.keyboard.type("1 + 1");
  await stored(page, YESTERDAY, "1 + 1");
  await expect(noteOf(page).locator("[data-section-type]")).toHaveCount(0);
});

test("an address becomes a link after a space or Enter, and typing goes on", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  await noteOf(page).pressSequentially("see www.youtube.com/x");
  await stored(page, YESTERDAY, "<div>see www.youtube.com/x</div>");
  await page.keyboard.type(" and https://a.example");
  await page.keyboard.press("Enter");
  await page.keyboard.type("next");
  await stored(page, YESTERDAY, "<div>next</div>");
  const links = noteOf(page).locator("a");
  await expect(links).toHaveText(["www.youtube.com/x", "https://a.example"]);
  await expect(links.first()).toHaveAttribute("href", "https://www.youtube.com/x");
  await expect(links.first()).toHaveAttribute("data-favicon", "youtube");
  await expect(noteOf(page)).toHaveText(/^see www\.youtube\.com\/x and https:\/\/a\.examplenext$/);
});

test("a click opens a link in a new tab, in every kind of text", async ({ page, context }) => {
  await context.route("https://a.example/**", (route) => route.fulfill({ body: "there" }));
  await open(page);
  for (const day of [YESTERDAY, "01-02-2026"]) {
    await page.evaluate(
      (on) => window.harness.write(on, { blocks: ['<div><a href="https://a.example/x">link</a></div>'] }),
      day,
    );
    await open(page, `/?date=${day}`);
    const opened = context.waitForEvent("page");
    await page.getByRole("link", { name: "link" }).click();
    const other = await opened;
    await expect(other).toHaveURL("https://a.example/x");
    expect(await other.evaluate(() => window.opener)).toBeNull();
    // The page with the note stays on its day.
    await expect(page).toHaveURL(new RegExp(`date=${day}$`));
    await other.close();
  }
});

test("keys strike text through and mark it as code", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  await noteOf(page).pressSequentially("a <b>");
  await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("ControlOrMeta+Shift+m");
  await stored(page, YESTERDAY, "<code>&lt;b&gt;</code>");
  await page.keyboard.press("ControlOrMeta+Shift+m");
  await expect(noteOf(page).locator("code")).toHaveCount(0);
  await expect(noteOf(page)).toHaveText("a <b>");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("ControlOrMeta+Shift+x");
  await expect(noteOf(page).locator("s, strike, del")).toHaveText("a <b>");
  await expect.poll(() => content(page)).toMatch(/^<div><(s|strike|del)>a &lt;b&gt;/);
});

test("code can be marked anywhere in a line, and undone", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  await noteOf(page).pressSequentially("above");
  await page.keyboard.press("Enter");
  await page.keyboard.type("one two three");
  await page.keyboard.press("Enter");
  await page.keyboard.type("below");
  await noteOf(page).getByText("one two").dblclick({ position: { x: 45, y: 8 } });
  await page.keyboard.press("ControlOrMeta+Shift+m");
  await stored(page, YESTERDAY, "<div>above</div><div>one <code>two</code> three");
  await page.keyboard.press("ControlOrMeta+z");
  await stored(page, YESTERDAY, "<div>above</div><div>one two three</div><div>below</div>");
  // Without a selection, it marks what is typed next.
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(" ");
  await page.keyboard.press("ControlOrMeta+Shift+m");
  await page.keyboard.type("x");
  await expect(noteOf(page).locator("code")).toHaveText(/^\u200b?x$/);
  await expect(noteOf(page).locator("div")).toHaveCount(3);
});

test("marking several lines as code does not run them together", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  await noteOf(page).pressSequentially("one");
  await page.keyboard.press("Enter");
  await page.keyboard.type("two");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("ControlOrMeta+Shift+m");
  await noteOf(page).getByText("two").click();
  await page.keyboard.press("End");
  await page.keyboard.type("!");
  await stored(page, YESTERDAY, "<div>two!</div>");
  await expect(noteOf(page)).toHaveText("onetwo!");
  await expect(noteOf(page).locator("div")).toHaveCount(2);
});

test("a link can be undone", async ({ page, browserName }) => {
  await open(page, `/?date=${YESTERDAY}`);
  await noteOf(page).pressSequentially("https://a.example ");
  await expect(noteOf(page).locator("a")).toHaveCount(1);
  // In WebKit the first time takes back only where the caret was.
  await page.keyboard.press("ControlOrMeta+z");
  if (browserName === "webkit") await page.keyboard.press("ControlOrMeta+z");
  await expect(noteOf(page).locator("a")).toHaveCount(0);
  await expect(noteOf(page)).toContainText("https://a.example");
});

test("of several new addresses, the one at the caret can still be typed on", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  await noteOf(page).focus();
  await page.keyboard.insertText("https://a.example www.b.example https://c.exam");
  await expect(noteOf(page).locator("a")).toHaveText(["https://a.example", "www.b.example"]);
  await page.keyboard.type("ple/x and");
  await expect(noteOf(page).locator("a")).toHaveText([
    "https://a.example",
    "www.b.example",
    "https://c.example/x",
  ]);
  await expect(noteOf(page)).toHaveText("https://a.example www.b.example https://c.example/x and");
});

test("an address that an input method completes becomes a link", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "Only Chromium can simulate an input method");
  await open(page, `/?date=${YESTERDAY}`);
  await noteOf(page).focus();
  const client = await page.context().newCDPSession(page);
  const text = "https://a.example ";
  await client.send("Input.imeSetComposition", { text, selectionStart: 18, selectionEnd: 18 });
  await expect(noteOf(page).locator("a")).toHaveCount(0);
  await client.send("Input.insertText", { text });
  await expect(noteOf(page).locator("a")).toHaveCount(1);
});

const run = '<div data-section-type="run">+run</div>';
const yoga = '<div data-section-type="yoga">+yoga</div>';
const press = async (page: Page, keys: string[]) => {
  for (const key of keys) await page.keyboard.press(key);
};
/** Opens a day whose note has these blocks. */
const openWith = async (page: Page, blocks: string[]) => {
  await open(page);
  await page.evaluate(([day, html]) => window.harness.write(day, { blocks: html }), [
    YESTERDAY,
    blocks,
  ] as const);
  await open(page, `/?date=${YESTERDAY}`);
};
const content = (page: Page) =>
  page.evaluate(async (day) => (await window.harness.read(day))?.blocks.join(""), YESTERDAY);

test("headers below each other each have their own colour", async ({ page }) => {
  const hues = () =>
    noteOf(page)
      .locator("[data-section-type]")
      .evaluateAll((all) =>
        all.map((one) => getComputedStyle(one).getPropertyValue("--section-hue")),
      );
  await openWith(page, [run, yoga, run]);
  await expect.poll(hues).toEqual(["225", "180", "225"]);
});

test("a hostile name of a section does not reach the styles", async ({ page }) => {
  await openWith(page, [`<div data-section-type='x"], * { display: none } ["'>+x</div>`, run]);
  await expect(noteOf(page)).toBeVisible();
  await expect(noteOf(page).locator("div")).toHaveCount(2);
  expect(await page.evaluate(() => document.adoptedStyleSheets[0].cssRules.length)).toBe(1);
});

test("a line with more than a name in it stays as it is", async ({ page }) => {
  const image = '<img data-image-id="i">';
  await openWith(page, [`<div>+run${image}</div>`, "<div>+ru<br>n</div>", "<div>end</div>"]);
  await noteOf(page).getByText("end").click();
  // To the line with the break, then to the one with the image.
  await press(page, ["Home", "ArrowLeft", "Enter"]);
  await page.keyboard.type("a");
  await expect.poll(() => content(page)).toContain("<div>a</div>");
  await noteOf(page).evaluate((note) => getSelection()?.collapse(note.firstChild?.firstChild ?? null, 4));
  await press(page, ["Enter"]);
  await page.keyboard.type("b");
  await expect.poll(() => content(page)).toContain("b");
  expect(await content(page)).toContain(image);
  expect(await content(page)).toMatch(/\+ru<br>n/);
  await expect(noteOf(page).locator("[data-section-type]")).toHaveCount(0);
});

test("beginning a section keeps the text when it is undone", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  await noteOf(page).pressSequentially("before");
  await press(page, ["Enter"]);
  await page.keyboard.type("+run ");
  await press(page, ["Enter"]);
  await expect(noteOf(page).locator("[data-section-type]")).toHaveText("+run");
  await press(page, ["ControlOrMeta+z"]);
  await page.keyboard.type("!");
  await expect(noteOf(page)).toHaveText(/^before\+run\s*!$/);
});

test("typing goes on in the right place after code is switched off", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  await noteOf(page).pressSequentially("a ");
  await press(page, ["ControlOrMeta+Shift+m"]);
  await page.keyboard.type("x");
  await press(page, ["ControlOrMeta+Shift+m"]);
  await page.keyboard.type("y");
  await expect.poll(() => content(page)).toMatch(/^<div>a xy(<br>)?<\/div>$/);
});

test("code keeps links, pictures and text that looks like HTML", async ({ page }) => {
  const kept = [
    '<a href="https://a.example/" target="_blank" rel="noopener noreferrer" data-favicon="youtube">link</a>',
    '<img data-image-id="i" data-image-type="image/png" alt="a.png">',
    "&lt;img src=x onerror=alert(1)&gt;",
  ];
  /** The same elements and text, whatever the order of the attributes. */
  const parts = () =>
    page.evaluate(async (day) => {
      const box = document.createElement("div");
      const parsed = new DOMParser().parseFromString(
        (await window.harness.read(day))?.blocks.join("") ?? "",
        "text/html",
      );
      box.append(...parsed.body.childNodes);
      const attributes = [...box.querySelectorAll("a, img")].map((one) =>
        Object.fromEntries([...one.attributes].map(({ name, value }) => [name, value])),
      );
      const codes = [...box.querySelectorAll("code")].map((one) => one.textContent).join("");
      return { text: box.textContent, attributes, codes };
    }, YESTERDAY);
  await openWith(page, [`<div>word ${kept.join(" ")} end</div>`]);
  const before = await parts();
  expect(before.attributes).toHaveLength(2);

  await noteOf(page).getByText("word").click();
  await noteOf(page).evaluate((note) => {
    const line = note.firstElementChild as Element;
    getSelection()?.setBaseAndExtent(line, 0, line, line.childNodes.length);
  });
  await press(page, ["ControlOrMeta+Shift+m"]);
  await expect.poll(parts).toEqual({ ...before, codes: before.text });
  await press(page, ["ControlOrMeta+Shift+m"]);
  await expect.poll(parts).toEqual(before);
});

test("a line that is all code can be plain again", async ({ page }) => {
  await openWith(page, ["<div>above</div>", "<div><code>all of it</code></div>"]);
  await noteOf(page).getByText("all of it").click();
  await press(page, ["ControlOrMeta+Shift+m"]);
  await expect.poll(() => content(page)).toMatch(/^<div>above<\/div><div>all of it(<br>)?<\/div>$/);
  await press(page, ["ControlOrMeta+z"]);
  await expect.poll(() => content(page)).toContain("<code>all of it</code>");
});

test("other marks stay when a line that is all code becomes plain", async ({ page }) => {
  await openWith(page, ["<div><code>one <b>two</b></code></div>"]);
  await noteOf(page).getByText("one").click();
  await press(page, ["ControlOrMeta+Shift+m"]);
  await expect.poll(() => content(page)).toMatch(/^<div>one <b>two<\/b>(<br>)?<\/div>$/);
});

test("a picture alone can be marked as code without being lost", async ({ page }) => {
  await openWith(page, ['<div>a<img data-image-id="i" alt="a.png">b</div>']);
  await noteOf(page).getByText("b").click();
  await noteOf(page).evaluate((note) => {
    const line = note.firstElementChild as Element;
    getSelection()?.setBaseAndExtent(line, 1, line, 2);
  });
  await press(page, ["ControlOrMeta+Shift+m"]);
  await expect.poll(() => content(page)).toMatch(/<code><img [^>]*data-image-id="i"[^>]*><\/code>/);
  // Not with the End key: the picture is on a line of its own.
  await noteOf(page).evaluate((note) => {
    const text = document.createTreeWalker(note, NodeFilter.SHOW_TEXT);
    while (text.nextNode()) if (text.currentNode.nodeValue === "b") getSelection()?.collapse(text.currentNode, 1);
  });
  await page.keyboard.type("c");
  await expect.poll(() => content(page)).toMatch(/data-image-id="i".*bc/);
});

test("a note can begin with code", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  await noteOf(page).focus();
  await press(page, ["ControlOrMeta+Shift+m"]);
  await page.keyboard.type("x");
  await expect.poll(() => content(page)).toMatch(/^<div><code>x<\/code>(<br>)?<\/div>$/);
});

test("code leaves other marks and line breaks alone", async ({ page }) => {
  await openWith(page, ["<div>one<br>two <b>bold</b> <i>last</i></div>"]);
  await noteOf(page).getByText("bold").dblclick();
  await press(page, ["ControlOrMeta+Shift+m"]);
  await expect(noteOf(page).locator("b code, code b")).toHaveText("bold");
  await press(page, ["ControlOrMeta+Shift+m"]);
  await expect(noteOf(page).locator("code")).toHaveCount(0);
  await expect(noteOf(page).locator("b")).toHaveText("bold");
  // Now `two`, right after the break.
  await noteOf(page).evaluate((note) => {
    const text = note.firstElementChild?.childNodes[2] as Text;
    getSelection()?.setBaseAndExtent(text, 0, text, 3);
  });
  await press(page, ["ControlOrMeta+Shift+m"]);
  await expect
    .poll(() => content(page))
    .toMatch(/^<div>one<br><code>two<\/code> <b>bold<\/b> <i>last<\/i>(<br>)?<\/div>$/);
});

test("the character that lets one type into code is not stored", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  await noteOf(page).pressSequentially("a ");
  await press(page, ["ControlOrMeta+Shift+m"]);
  await page.keyboard.type("x");
  await expect.poll(() => content(page)).toMatch(/^<div>a <code>x<\/code>(<br>)?<\/div>$/);
  await press(page, ["Enter"]);
  await page.keyboard.type("+run");
  await press(page, ["Enter", "ArrowUp", "End", "ControlOrMeta+Shift+m"]);
  await expect(noteOf(page).locator("[data-section-type]")).toHaveCount(1);
});

test("an undone link stays undone, and other lines are left alone", async ({ page }) => {
  await openWith(page, ["<div>see https://old.example now</div>", "<div>end</div>"]);
  await noteOf(page).getByText("end").click();
  await press(page, ["End"]);
  await page.keyboard.type(" https://a.example ");
  await expect(noteOf(page).locator("a")).toHaveText(["https://a.example"]);
  await expect.poll(() => content(page)).toContain(
    '<a href="https://a.example" target="_blank" rel="noopener noreferrer">https://a.example</a>',
  );
  await press(page, ["ControlOrMeta+z"]);
  await expect(async () => {
    if ((await noteOf(page).locator("a").count()) > 0) await press(page, ["ControlOrMeta+z"]);
    await expect(noteOf(page).locator("a")).toHaveCount(0, { timeout: 200 });
  }).toPass();
  await press(page, ["End"]);
  await page.keyboard.type(" more words");
  await expect(noteOf(page)).toContainText("more words");
  await expect(noteOf(page).locator("a")).toHaveCount(0);
});

test("typing goes on after the address if the browser makes no link", async ({ page }) => {
  await page.addInitScript(() => {
    const original = document.execCommand.bind(document);
    document.execCommand = (command, ...rest) =>
      command !== "createLink" && original(command, ...rest);
  });
  await open(page, `/?date=${YESTERDAY}`);
  await noteOf(page).pressSequentially("https://a.example and more");
  await expect(noteOf(page)).toHaveText("https://a.example and more");
});

test("only links to the web open from a note", async ({ page, context }) => {
  await openWith(page, [
    '<div><a href="javascript:document.title=1">script</a> <a href="data:text/html,x">data</a>' +
      ' <a href="tel:1">phone</a></div>',
  ]);
  let opened = 0;
  context.on("page", () => opened++);
  for (const name of ["script", "data", "phone"]) await noteOf(page).getByText(name).click();
  await page.keyboard.type("!");
  await expect(noteOf(page)).toContainText("!");
  expect(opened).toBe(0);
  expect(await page.title()).not.toBe("1");
});
