import { expect, it } from "vitest";
import { imageIds, toBlocks, withImages } from "../src/html";
import "./oldApp";

const rule =
  '<hr data-timestamp="2026-03-10T09:00:00.000Z" data-label="9:00 AM" contenteditable="false">';

it.each<[string, string, string[]]>([
  ["paragraphs", "<p>a</p><div>b</div>", ["<p>a</p>", "<div>b</div>"]],
  [
    "loose text around a rule",
    `a &amp; <b>b</b><br>c${rule}d`,
    ["<div>a &amp; <b>b</b><br>c</div>", rule, "<div>d</div>"],
  ],
  ["space between paragraphs", "<p>a</p>\n  <p>b</p>", ["<p>a</p>", "<p>b</p>"]],
  ["a loose image", '<img data-image-id="i">', ['<div><img data-image-id="i"></div>']],
  ["an empty line", "<p>a</p><br><p>b</p>", ["<p>a</p>", "<div><br></div>", "<p>b</p>"]],
  ["an unfinished upload", '<div>a<img data-image-id="uploading"></div>', ["<div>a</div>"]],
  ["leading space inside text", "a <i>b</i> c", ["<div>a <i>b</i> c</div>"]],
  ["nothing", "", []],
])("splits %s", (_name, html, blocks) => {
  expect(toBlocks(html)).toEqual(blocks);
});

it("splits its own output the same way", () => {
  const blocks = toBlocks(`a<p>b</p>c<br>d${rule}<blockquote>e</blockquote>`);
  expect(toBlocks(blocks.join(""))).toEqual(blocks);
});

it("neither runs nor loads anything", () => {
  const hostile =
    '<img src="https://example.com/x" onerror="globalThis.hacked = true"><script>globalThis.hacked = true</script>';
  toBlocks(hostile);
  expect(globalThis).not.toHaveProperty("hacked");
});

it("lists each image once", () => {
  expect(
    imageIds([
      '<p><img data-image-id="a"><img></p>',
      '<img data-image-id="b"><img data-image-id="a">',
    ]),
  ).toEqual(["a", "b"]);
});

it("points images at their new ids and adds what the old app kept elsewhere", () => {
  const details = { name: 'a "b".png', type: "image/png", width: 4, height: 3 };
  const found = new Map([
    ["a", { id: "A", details }],
    ["b", { id: "B", details }],
    ["c", { id: "C", details: null }],
  ]);
  expect(
    withImages(
      [
        '<p>x<img data-image-id="a"></p>',
        '<img data-image-id="b" alt="own" width="8" height="6">',
        '<img data-image-id="c">',
        "<p>y &amp; z</p>",
      ],
      found,
    ),
  ).toEqual([
    '<p>x<img data-image-id="A" data-image-type="image/png" alt="a &quot;b&quot;.png" width="4" height="3"></p>',
    '<img data-image-id="B" alt="own" width="8" height="6" data-image-type="image/png">',
    '<img data-image-id="C">',
    "<p>y &amp; z</p>",
  ]);
});
