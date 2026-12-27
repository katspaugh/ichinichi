import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { composer, entries, expect, open, stored, test, TODAY, YESTERDAY } from "./app";

const noteOf = (page: Page) => page.getByRole("textbox", { name: "Note" });
const pictures = (page: Page) => page.locator("[contenteditable] img[data-state=Picture]");

/** Draws an image file. `noise` makes it big, because it cannot be compressed. */
async function draw(page: Page, type: string, size: [number, number], fill: string) {
  const data = await page.evaluate(
    async ([kind, width, height, colour]) => {
      const canvas = Object.assign(document.createElement("canvas"), { width, height });
      const context = canvas.getContext("2d") as CanvasRenderingContext2D;
      if (colour === "noise") {
        const pixels = context.createImageData(width, height);
        for (let i = 0; i < pixels.data.length; i++) {
          pixels.data[i] = i % 4 === 3 ? 255 : Math.floor(Math.random() * 256);
        }
        context.putImageData(pixels, 0, 0);
      } else {
        context.fillStyle = colour;
        context.fillRect(0, 0, width, height);
      }
      return canvas.toDataURL(kind);
    },
    [type, ...size, fill] as const,
  );
  return { name: "photo.png", mimeType: type, buffer: Buffer.from(data.split(",")[1], "base64") };
}

async function choose(page: Page, files: Parameters<ReturnType<Page["locator"]>["setInputFiles"]>[0]) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Insert image" }).click();
  await (await chooser).setFiles(files);
}

/** Pastes or drops a file at a line, or beside the text, as far as a script can. */
const give = (page: Page, how: "paste" | "drop", text: string | null, file: { name: string; mimeType: string; buffer: Buffer }) =>
  page.evaluate(
    async ([kind, on, name, type, base64]) => {
      const data = new DataTransfer();
      const bytes = Uint8Array.from(atob(base64), (one) => one.charCodeAt(0));
      data.items.add(new File([bytes], name, { type }));
      const lines = [...document.querySelectorAll("[contenteditable] div")];
      const line = lines.find((one) => one.textContent === on) ?? document.body;
      const box = line.getBoundingClientRect();
      const init = { bubbles: true, cancelable: true };
      // Firefox does not let a script choose the clipboard of an event.
      const paste = Object.defineProperty(new Event("paste", init), "clipboardData", { value: data });
      const at = { clientX: box.x + 2, clientY: box.y + 5 };
      line.dispatchEvent(
        kind === "paste" ? paste : new DragEvent("drop", { ...init, ...at, dataTransfer: data }),
      );
    },
    [how, text, file.name, file.mimeType, file.buffer.toString("base64")] as const,
  );

test("the button puts an image after the caret's line, and it is there after a reload", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  await noteOf(page).pressSequentially("one");
  await page.keyboard.press("Enter");
  await page.keyboard.type("two");
  await noteOf(page).getByText("one").click();
  await choose(page, await draw(page, "image/png", [40, 30], "red"));
  await expect(pictures(page)).toHaveCount(1);
  // The caret is still where it was.
  await page.keyboard.press("End");
  await page.keyboard.type("!");
  await stored(page, YESTERDAY, "<div>one!</div><div><img data-image-id=");
  await stored(page, YESTERDAY, '" data-image-type="image/png" alt="photo.png" width="40" height="30"></div><div>two</div>');
  await page.reload();
  await expect(pictures(page)).toHaveCount(1);
  expect(await pictures(page).evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBe(40);
});

test("an image can begin today's entry, and the text goes on under it", async ({ page }) => {
  await open(page, `/?date=${TODAY}`);
  const file = await draw(page, "image/png", [40, 30], "red");
  await choose(page, [file, file]);
  await expect(pictures(page)).toHaveCount(2);
  await composer(page).locator("div").last().click();
  await page.keyboard.type("under it");
  await stored(page, TODAY, "</div><div>under it</div>");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(entries(page).locator("img[data-state=Picture]")).toHaveCount(2);
  await expect(entries(page)).toHaveCount(1);
});

test("an image can be pasted, and dropped on a line", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  await noteOf(page).pressSequentially("one");
  await page.keyboard.press("Enter");
  await page.keyboard.type("two");
  const file = await draw(page, "image/png", [40, 30], "red");
  await give(page, "paste", "two", { ...file, name: "pasted.png" });
  await expect(pictures(page)).toHaveCount(1);
  await give(page, "drop", "one", { ...file, name: "dropped.png" });
  await expect(pictures(page)).toHaveCount(2);
  const lines = await noteOf(page).evaluate((note) =>
    [...note.children].map((line) => line.querySelector("img")?.alt ?? line.textContent),
  );
  expect(lines).toEqual(["one", "dropped.png", "two", "pasted.png", ""]);
});

test("a big photo is made smaller, and a drawing becomes PNG", async ({ page }) => {
  test.slow();
  await open(page, `/?date=${YESTERDAY}`);
  const photo = await draw(page, "image/png", [3300, 1100], "noise");
  expect(photo.buffer.length).toBeGreaterThan(5_000_000);
  const svg = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="20"><script>alert(1)</script></svg>',
  );
  await choose(page, [photo, { name: "drawing.svg", mimeType: "image/svg+xml", buffer: svg }]);
  await expect(pictures(page)).toHaveCount(2, { timeout: 30_000 });
  const found = await pictures(page).evaluateAll((images) =>
    Promise.all(
      (images as HTMLImageElement[]).map(async (image) => {
        const blob = await (await fetch(image.src)).blob();
        return { type: blob.type, size: blob.size, width: image.naturalWidth, height: image.naturalHeight };
      }),
    ),
  );
  expect(found[0].type).toBe("image/jpeg");
  expect(found[0].size).toBeLessThanOrEqual(2 * 1024 * 1024);
  expect(found[0].width).toBeLessThanOrEqual(3000);
  expect(found[0].width / found[0].height).toBeCloseTo(3, 1);
  expect(found[1]).toMatchObject({ type: "image/png", width: 50, height: 20 });
});

test("what cannot be added is named, and the text stays", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  await noteOf(page).pressSequentially("text");
  const good = await draw(page, "image/png", [40, 30], "red");
  const bad = { name: "report.pdf", mimeType: "application/pdf", buffer: Buffer.from("no image") };
  await choose(page, [bad, good]);
  await expect(page.getByRole("alert")).toHaveText(
    /Not added: “report\.pdf”\. This browser cannot read it as an image\./,
  );
  await expect(pictures(page)).toHaveCount(1);
  await page.getByRole("button", { name: "Dismiss" }).click();
  await page.evaluate(() => window.harness.setFull(true));
  await choose(page, good);
  await expect(page.getByRole("alert")).toHaveText(/“photo\.png”\. This device is out of space\./);
  await expect(noteOf(page)).toContainText("text");
  await expect(noteOf(page).locator("img")).toHaveCount(1);
});

test("an image reaches its day even if the user has gone on to another", async ({ page }) => {
  test.slow();
  await open(page, `/?date=${YESTERDAY}`);
  const photo = await draw(page, "image/png", [2400, 1100], "noise");
  await choose(page, photo);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Saturday, December 26, 2026" }).click();
  await expect(composer(page)).toBeVisible();
  await expect
    .poll(() => page.evaluate(async (on) => (await window.harness.read(on))?.blocks[0], YESTERDAY), { timeout: 30_000 })
    .toContain("<img data-image-id");
  await expect(composer(page).locator("img")).toHaveCount(0);
});

test("a picture can be dragged to another line", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "Only Chromium drags for real in tests");
  await open(page, `/?date=${YESTERDAY}`);
  await noteOf(page).pressSequentially("one");
  await page.keyboard.press("Enter");
  await page.keyboard.type("two");
  await choose(page, await draw(page, "image/png", [60, 40], "red"));
  await expect(pictures(page)).toHaveCount(1);
  await pictures(page).dragTo(noteOf(page).getByText("one"), { targetPosition: { x: 1, y: 8 } });
  await expect
    .poll(() => noteOf(page).evaluate((note) => note.innerHTML.indexOf("<img") < note.innerHTML.indexOf("two")))
    .toBe(true);
  await expect(pictures(page)).toHaveCount(1);
  await expect(noteOf(page).locator("img")).toHaveCount(1);
});

test("images of another device appear once sync is there, whatever is known of them", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  const png = (await draw(page, "image/png", [40, 30], "red")).buffer.toString("base64");
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="50" height="20"/>').toString("base64");
  const block =
    '<div><img data-image-id="a" data-image-type="image/png"><img data-image-id="b">' +
    '<img data-image-id="c" data-image-type="image/svg+xml"></div>';
  await page.evaluate(
    ([day, image]) => window.harness.writeElsewhere(day, () => [image]),
    [YESTERDAY, block],
  );
  await expect(noteOf(page).locator("img[data-state=Missing]")).toHaveCount(3);
  await page.evaluate((images) => window.harness.offerImages(images), { a: png, b: png, c: svg });
  await expect(pictures(page)).toHaveCount(3);
  // They are on this device now, and still what they claimed to be.
  await page.reload();
  await expect(pictures(page)).toHaveCount(3);
  await expect(noteOf(page).locator("img[data-state=Failed]")).toHaveCount(0);
  await stored(page, YESTERDAY, block);
});

test("a stored image that is damaged says so, and stays in the note", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  const block = '<div><img data-image-id="a" data-image-type="image/png"></div>';
  await page.evaluate(([day, image]) => window.harness.writeElsewhere(day, () => [image]), [YESTERDAY, block]);
  const image = noteOf(page).locator("img");
  await expect(image).toHaveAttribute("title", "Not on this device yet");
  const noImage = Buffer.from("no image").toString("base64");
  await page.evaluate((a) => window.harness.offerImages({ a }), noImage);
  await expect(image).toHaveAttribute("title", "Failed to load image");
  await expect(image).toHaveAttribute("data-state", "Failed");
  // It can still be seen that there is something.
  expect((await image.boundingBox())?.height).toBeGreaterThan(40);
  await stored(page, YESTERDAY, block);
});

test("a file dropped beside the text goes to the end, and on a closed day it is refused aloud", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  await noteOf(page).pressSequentially("one");
  await page.keyboard.press("Enter");
  await page.keyboard.type("two");
  // The caret does not matter here.
  await noteOf(page).getByText("one").click();
  const file = await draw(page, "image/png", [40, 30], "red");
  await give(page, "drop", null, file);
  await expect(pictures(page)).toHaveCount(1);
  await stored(page, YESTERDAY, "<div>one</div><div>two</div><div><img ");
  await page.evaluate(() => window.harness.write("01-12-2026", { blocks: ["<div>old</div>"] }));
  await open(page, "/?date=01-12-2026");
  await expect(page.getByText("Read only")).toBeVisible();
  await give(page, "drop", null, file);
  await expect(page.getByRole("alert")).toHaveText(/“photo\.png”\. This day is read only\./);
});

test("the export has the image, and the note in it shows it", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  await noteOf(page).pressSequentially("one");
  const photo = await draw(page, "image/png", [40, 30], "red");
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="50" height="20"/>');
  await choose(page, [
    { ...photo, name: "my [red] photo.png" },
    { name: "drawing.svg", mimeType: "image/svg+xml", buffer: svg },
  ]);
  await expect(pictures(page)).toHaveCount(2);
  await stored(page, YESTERDAY, 'alt="drawing.svg"');
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Open settings" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export as Markdown" }).click();
  const files = unzipSync(await readFile(await (await download).path()));
  const [first, second] = ["images/2026-12-25-1.png", "images/2026-12-25-2.png"];
  expect(Object.keys(files).sort()).toEqual(["2026-12-25.md", first, second]);
  // A small file is not changed at all. The drawing is a PNG now, whatever its name says.
  expect(Buffer.from(files[first]).equals(photo.buffer)).toBe(true);
  expect([...files[second].slice(1, 4)]).toEqual([..."PNG"].map((one) => one.charCodeAt(0)));
  const text = strFromU8(files["2026-12-25.md"]);
  expect(text).toContain(`](${first})`);
  expect(text).toContain(`![drawing.svg](${second})`);
});

test("a picture that is marked as code stays, on the page and in the note", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  await noteOf(page).pressSequentially("one");
  await choose(page, await draw(page, "image/png", [40, 30], "red"));
  await expect(pictures(page)).toHaveCount(1);
  await stored(page, YESTERDAY, "<img");
  const read = () =>
    page.evaluate(async (day) => (await window.harness.read(day))?.blocks.join(""), YESTERDAY);
  const image = /<img [^>]*>/.exec((await read()) ?? "")?.[0] ?? "";
  const toggle = async () => {
    await noteOf(page).evaluate((note) => {
      const line = note.querySelector("img")?.closest("div") as Element;
      getSelection()?.setBaseAndExtent(line, 0, line, line.childNodes.length);
    });
    await page.keyboard.press("ControlOrMeta+Shift+m");
  };
  await noteOf(page).getByText("one").click();
  await toggle();
  await stored(page, YESTERDAY, "<code>");
  const attributes = (html: string) => [...html.matchAll(/[\w-]+="[^"]*"/g)].map(([one]) => one).sort();
  expect(attributes(/<img [^>]*>/.exec((await read()) ?? "")?.[0] ?? "")).toEqual(attributes(image));
  await expect(pictures(page)).toHaveCount(1);
  await toggle();
  await expect.poll(read).not.toContain("<code>");
  expect(attributes(/<img [^>]*>/.exec((await read()) ?? "")?.[0] ?? "")).toEqual(attributes(image));
  await expect(pictures(page)).toHaveCount(1);
});

test("the button puts an image into the entry with the caret, not into the box", async ({ page }) => {
  await open(page, `/?date=${TODAY}`);
  await composer(page).pressSequentially("one");
  await page.keyboard.press("Enter");
  await page.keyboard.type("two");
  await page.keyboard.press("ControlOrMeta+Enter");
  await entries(page).getByText("one").click();
  await choose(page, await draw(page, "image/png", [40, 30], "red"));
  await expect(entries(page).locator("img[data-state=Picture]")).toHaveCount(1);
  await expect(composer(page).locator("img")).toHaveCount(0);
  await expect(entries(page)).toHaveCount(1);
  await stored(page, TODAY, "<div>one</div><div><img ");
  await stored(page, TODAY, "></div><div>two</div>");
  // Back in the box, it goes there.
  await composer(page).click();
  await choose(page, await draw(page, "image/png", [40, 30], "red"));
  await expect(composer(page).locator("img[data-state=Picture]")).toHaveCount(1);
});

test("a picker that covers the app does not disturb the entry that is being written", async ({ page }) => {
  await open(page, `/?date=${TODAY}`);
  await composer(page).pressSequentially("before");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Insert image" }).click();
  const setVisible = (state: "hidden" | "visible") =>
    page.evaluate((now) => {
      Object.defineProperty(document, "visibilityState", { value: now, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
      dispatchEvent(new Event(now === "hidden" ? "blur" : "focus"));
    }, state);
  // As on a phone, where the camera is an app of its own.
  await setVisible("hidden");
  await page.clock.runFor(60_000);
  await setVisible("visible");
  await (await chooser).setFiles(await draw(page, "image/png", [40, 30], "red"));
  await expect(composer(page).locator("img[data-state=Picture]")).toHaveCount(1);
  await expect(composer(page)).toHaveText("before");
  await expect(entries(page)).toHaveCount(0);
  await page.keyboard.type(" and after");
  await expect(composer(page)).toHaveText("before and after");
});

test("the browser asks before it leaves the page while an image is being stored", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  await noteOf(page).pressSequentially("text");
  await stored(page, YESTERDAY, "text");
  let stays = true;
  const asked: string[] = [];
  page.on("dialog", (dialog) => {
    asked.push(dialog.type());
    void (stays ? dialog.dismiss() : dialog.accept());
  });
  const file = await draw(page, "image/png", [40, 30], "red");
  await page.evaluate(() => window.harness.holdImages(true));
  await choose(page, file);
  await page.evaluate(() => location.reload());
  await expect.poll(() => asked).toEqual(["beforeunload"]);
  await page.evaluate(() => window.harness.holdImages(false));
  await expect(pictures(page)).toHaveCount(1);

  // Whoever leaves all the same loses this one image, and nothing else.
  await page.evaluate(() => window.harness.holdImages(true));
  await choose(page, file);
  stays = false;
  await page.evaluate(() => location.reload());
  await expect.poll(() => asked).toHaveLength(2);
  await page.waitForFunction(() => "harness" in window);
  await expect(noteOf(page)).toContainText("text");
  await expect(noteOf(page).locator("img")).toHaveCount(1);
});

test("a page that has to reload does so once the image is stored, if the user stayed", async ({ page, browserName }) => {
  // Seen without any code of ours: the page is told that it ends, but no request follows.
  test.skip(browserName === "firefox", "After a cancelled reload, Firefox does no other here");
  await open(page, `/?date=${YESTERDAY}`);
  let asked = 0;
  page.on("dialog", (dialog) => {
    asked++;
    void dialog.dismiss();
  });
  let loads = 0;
  page.on("load", () => void loads++);
  await page.evaluate(() => window.harness.holdImages(true));
  await choose(page, await draw(page, "image/png", [40, 30], "red"));
  // A link from an email, opened in this tab. It needs a new start.
  await page.evaluate(() => void (location.hash = "#error_code=otp_expired"));
  // It waits three seconds for the image first.
  await expect.poll(() => asked, { timeout: 15_000 }).toBe(1);
  expect(loads).toBe(0);
  await page.evaluate(() => window.harness.holdImages(false));
  await expect.poll(() => loads, { timeout: 15_000 }).toBe(1);
  await open(page, `/?date=${YESTERDAY}`);
  await expect(pictures(page)).toHaveCount(1);
  expect(asked).toBe(1);
});

test("a drawing with a background is PNG, and so is a big image with one small hole", async ({ page }) => {
  test.slow();
  await open(page, `/?date=${YESTERDAY}`);
  const svg = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="20"><rect width="50" height="20" fill="red"/></svg>',
  );
  const holed = await page.evaluate(async () => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 2000, height: 700 });
    const context = canvas.getContext("2d") as CanvasRenderingContext2D;
    const pixels = context.createImageData(2000, 700);
    for (let i = 0; i < pixels.data.length; i++) {
      pixels.data[i] = i % 4 === 3 ? 255 : Math.floor(Math.random() * 256);
    }
    context.putImageData(pixels, 0, 0);
    context.clearRect(1001, 351, 6, 6);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  await choose(page, [
    { name: "drawing.svg", mimeType: "image/svg+xml", buffer: svg },
    { name: "hole.png", mimeType: "image/png", buffer: Buffer.from(holed, "base64") },
  ]);
  await expect(pictures(page)).toHaveCount(2, { timeout: 30_000 });
  const types = await noteOf(page)
    .locator("img")
    .evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.imageType));
  expect(types).toEqual(["image/png", "image/png"]);
});

test("a picture that is dragged with its file moves, and is not added again", async ({ page }) => {
  await open(page, `/?date=${YESTERDAY}`);
  await noteOf(page).pressSequentially("one");
  await choose(page, await draw(page, "image/png", [40, 30], "red"));
  await expect(pictures(page)).toHaveCount(1);
  // Some browsers add the file. Only the events are tested here, and not the move.
  await pictures(page).evaluate((image) => {
    const data = new DataTransfer();
    data.items.add(new File(["x"], "photo.png", { type: "image/png" }));
    const init = { bubbles: true, cancelable: true, dataTransfer: data };
    image.dispatchEvent(new DragEvent("dragstart", init));
    for (const target of [image, document.body]) target.dispatchEvent(new DragEvent("drop", init));
  });
  await noteOf(page).getByText("one").click();
  await page.keyboard.press("End");
  await page.keyboard.type("!");
  await stored(page, YESTERDAY, "one!");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(noteOf(page).locator("img")).toHaveCount(1);
});
