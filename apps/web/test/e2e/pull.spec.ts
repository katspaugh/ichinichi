import type { Page } from "@playwright/test";
import { expect, open, test, TODAY, YESTERDAY } from "./app";

test.skip(({ browserName }) => browserName !== "chromium", "Only Chromium can simulate a finger");
test.use({ viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true });

const day = (page: Page, name: string) => page.getByRole("heading", { name });
/** Runs `use` with the element that scrolls. */
async function inPane<A>(page: Page, use: (element: HTMLElement) => A) {
  const element = await page.getByRole("heading", { level: 1 }).evaluateHandle((heading) => {
    let parent = heading.parentElement as HTMLElement;
    while (getComputedStyle(parent).overflowY !== "auto")
      parent = parent.parentElement as HTMLElement;
    return parent;
  });
  return element.evaluate(use);
}
const pane = (page: Page) =>
  inPane(page, (element) => ({
    top: element.scrollTop,
    y: Math.round(element.getBoundingClientRect().top),
  }));

/** Drags one finger, as the browser itself reports it, so that it may scroll the page. */
async function drag(page: Page, by: number, whileHeld?: () => Promise<void>) {
  const session = await page.context().newCDPSession(page);
  const start = 333 - by / 2;
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", y?: number) =>
    session.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: y === undefined ? [] : [{ x: 180, y }],
    });
  await touch("touchStart", start);
  for (let step = 1; step <= 10; step++) await touch("touchMove", start + (by * step) / 10);
  await whileHeld?.();
  await touch("touchEnd");
}

const scrolled = (page: Page) => expect.poll(async () => (await pane(page)).top);
const december = (day: number) => `December ${day}, 2026`;

test.beforeEach(async ({ page }) => {
  await open(page, `/?date=${TODAY}`);
  await page.evaluate(async () => {
    const lines = Array.from({ length: 60 }, (_, line) => `<div>line ${line}</div>`);
    await window.harness.write("01-12-2026", { blocks: ["<div>short</div>"] });
    await window.harness.write("05-12-2026", { blocks: lines });
    await window.harness.write("08-12-2026", { blocks: lines });
  });
  await open(page, `/?date=05-12-2026`);
  await expect(page.getByText("line 59")).toBeAttached();
});

test("pulling past the top or bottom opens the note before or after", async ({ page }) => {
  await drag(page, 200);
  await expect(day(page, december(1))).toBeVisible();
  // There is no note before this one.
  await drag(page, 200);
  await expect(day(page, december(1))).toBeVisible();
  // It fits on the screen, so it can be pulled both ways.
  await drag(page, -200);
  await expect(day(page, december(5))).toBeVisible();
});

test("the next note opens at its top, also if it was open before", async ({ page }) => {
  const pullOn = async () => {
    await page.getByText("line 59").waitFor();
    await inPane(page, (element) => element.scrollTo(0, element.scrollHeight));
    await drag(page, -200);
  };
  await pullOn();
  await expect(day(page, december(8))).toBeVisible();
  await drag(page, 200);
  await expect(day(page, december(5))).toBeVisible();
  await pullOn();
  await expect(day(page, december(8))).toBeVisible();
  await expect(page.getByText("line 59")).toBeAttached();
  await scrolled(page).toBe(0);
});

test("scrolling and short pulls stay on the day, and only a pull stops the browser", async ({
  page,
}) => {
  await page.evaluate(() => {
    Object.assign(window, { stopped: 0 });
    document.addEventListener("touchmove", (event) => {
      if (event.defaultPrevented) (window as unknown as { stopped: number }).stopped++;
    });
  });
  const stopped = () => page.evaluate(() => (window as unknown as { stopped: number }).stopped);
  await drag(page, -200);
  await scrolled(page).toBeGreaterThan(100);
  await drag(page, 400);
  await scrolled(page).toBe(0);
  expect(await stopped()).toBe(0);
  await expect(day(page, december(5))).toBeVisible();

  const { y } = await pane(page);
  await drag(page, 80, async () => expect((await pane(page)).y).toBe(y + 24));
  await expect.poll(async () => (await pane(page)).y).toBe(y);
  expect(await stopped()).toBeGreaterThan(5);
  await expect(day(page, december(5))).toBeVisible();
});

test("a pull does not leave a text that is being edited, like the arrow keys", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  const note = page.getByRole("textbox", { name: "Note" });
  await note.tap();
  // Nothing is written yet, so there is nothing to interrupt.
  await drag(page, 200);
  await expect(day(page, december(8))).toBeVisible();

  await open(page, `/?date=${YESTERDAY}`);
  await note.tap();
  await note.pressSequentially("dear diary");
  const { y } = await pane(page);
  await drag(page, 200, async () => expect((await pane(page)).y).toBe(y));
  await expect(day(page, december(25))).toBeVisible();
  await expect(note).toBeFocused();

  await note.evaluate((element) => (element as HTMLElement).blur());
  await drag(page, 200);
  await expect(day(page, december(8))).toBeVisible();
});

test("today can be pulled although its empty box has the caret", async ({ page }) => {
  await open(page, `/?date=${TODAY}`);
  await expect(page.getByRole("textbox", { name: "New entry" })).toBeFocused();
  await drag(page, 200);
  await expect(day(page, december(8))).toBeVisible();
});
