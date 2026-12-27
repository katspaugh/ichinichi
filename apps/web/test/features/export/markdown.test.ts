import { parseDay, type Day } from "@ichinichi/core";
import { describe, expect, it } from "vitest";
import { fileOf, toMarkdown, type ImageInNote } from "../../../src/features/export/markdown";

/** The cases and expected texts come from src/__tests__/exportNotes.test.ts. */
const plain = (...blocks: string[]) => toMarkdown(blocks, () => null);

it.each([
  ["16-03-2026", "2026-03-16"],
  ["01-01-2020", "2020-01-01"],
  ["31-12-1999", "1999-12-31"],
])("names the file of %s so that files sort by date", (day, name) => {
  expect(fileOf(parseDay(day) as Day)).toBe(name);
});

describe("Markdown", () => {
  it.each([
    ["<p>Hello world</p>", "Hello world"],
    ["<b>bold</b>", "**bold**"],
    ["<i>italic</i>", "_italic_"],
    ['<a href="https://example.com">link</a>', "[link](https://example.com)"],
    ["<h1>Title</h1>", "# Title"],
    ["<h2>Sub</h2>", "## Sub"],
    ["<blockquote>quote</blockquote>", "> quote"],
    ["<code>const x = 1</code>", "`const x = 1`"],
    ['<div data-section-type="trumpet">+trumpet</div>', "## +trumpet"],
    ['<hr data-timestamp="2026-03-04T07:06:25.486Z">', "---"],
    ['<img data-image-id="abc123">', "<!-- image: abc123 -->"],
    ["<p></p>", ""],
  ])("of %s is %s, as in the old app", (html, markdown) => {
    expect(plain(html)).toBe(markdown);
  });

  it("of a whole note keeps times and sections in order", () => {
    expect(
      plain(
        '<hr data-timestamp="2026-03-04T07:06:25.486Z" data-label="8:06 AM" contenteditable="false">',
        "<div>Some text here.</div>",
        '<div data-section-type="dream">+dream</div>',
        "<div>Dream content.</div>",
      ),
    ).toBe("---\n<!-- time: 8:06 AM -->\n\nSome text here.\n\n## +dream\n\nDream content.");
  });

  it("shows an image that is in the archive", () => {
    const seen: ImageInNote[] = [];
    const markdown = toMarkdown(
      ['<div><img data-image-id="b1" data-image-type="image/jpeg" alt="a [cat]\n\\ dog"></div>'],
      (image) => {
        seen.push(image);
        return "images/2026-12-27-1.jpg";
      },
    );
    expect(markdown).toBe("![a \\[cat\\] \\\\ dog](images/2026-12-27-1.jpg)");
    expect(seen).toEqual([{ id: "b1", type: "image/jpeg", name: "a [cat]\n\\ dog" }]);
  });
});
