// @vitest-environment jsdom
import { expect, it } from "vitest";
import { sanitize } from "../../src/features/editor/html";

const clean = (html: string) => {
  const box = document.createElement("div");
  box.append(sanitize(html));
  return box.innerHTML;
};

it("keeps what the editor writes", () => {
  for (const html of [
    `<div>a <b>b</b> <i>c</i> <u>d</u> <s>e</s> <code>f</code><br></div>`,
    `<hr data-timestamp="t" data-label="8:06 AM" contenteditable="false">`,
    `<div data-section-type="run">+run</div>`,
    `<img data-image-id="abc" alt="x" width="10" height="20" data-image-type="image/png">`,
    `<a href="https://example.com/" target="_blank" rel="noopener noreferrer">x</a>`,
  ]) {
    expect(clean(html)).toBe(html);
  }
});

it.each([
  ["scripts", `<script>alert(1)</script>`, ""],
  ["handlers", `<img src="x" onerror="alert(1)" data-image-id="a">`, `<img data-image-id="a">`],
  ["frames", `<iframe src="https://example.com"></iframe>`, ""],
  ["script links", `<a href="javascript:alert(1)">x</a>`, `<a>x</a>`],
  ["styles", `<div style="position:fixed" class="x">a</div>`, `<div>a</div>`],
  ["style sheets", `<style>*{display:none}</style>`, ""],
  ["pictures from elsewhere", `<img src="https://example.com/track.png">`, "<img>"],
  ["vector images", `<svg><script>alert(1)</script></svg>`, ""],
  ["forms", `<form action="https://example.com"><input name="a">hi</form>`, "hi"],
])("drops %s", (_, html, expected) => {
  expect(clean(html)).toBe(expected);
});
