import { composer, entries, expect, open, stored, test, TODAY, YESTERDAY } from "./app";

const noteOf = (page: Parameters<typeof composer>[0]) => page.getByRole("textbox", { name: "Note" });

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
    await expect(page).toHaveURL(`/?date=${day}`);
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
