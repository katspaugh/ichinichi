// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Shown } from "../../src/features/editor/images";
import type { Place } from "../../src/features/editor/machine";
import { connectRegion, type Media, type Region, type RegionEdit } from "../../src/features/editor/region";

let element: HTMLDivElement;
let edits: RegionEdit[];
let region: Region;
let files: Array<[names: string[], place: Place | null]>;
const watching = new Map<string, (shown: Shown) => void>();
const media: Media = {
  onFiles: (added, place) => void files.push([added.map(({ name }) => name), place]),
  watch: (id, _, show) => {
    watching.set(id, show);
    return () => void watching.delete(id);
  },
};
const p = (text: string) => `<div>${text}</div>`;

beforeEach(() => {
  element = document.createElement("div");
  element.contentEditable = "true";
  document.body.append(element);
  edits = [];
  files = [];
  region = connectRegion(element, (edit) => void edits.push(edit), media);
});
afterEach(() => {
  region.disconnect();
  element.remove();
});

const caret = (node: Node, offset: number) => getSelection()?.setBaseAndExtent(node, offset, node, offset);
const caretAt = () => [getSelection()?.anchorNode, getSelection()?.anchorOffset];
const type = (node: Text, text: string) => {
  node.data = text;
  caret(node, text.length);
  element.dispatchEvent(new Event("input", { bubbles: true }));
};
const textOf = (index: number) => element.children[index].firstChild as Text;

describe("adding text", () => {
  it("puts it at the end as if the user had written it, with the caret in it", () => {
    region.show({ blocks: [p("a")], seen: 0 });
    region.append([p("+run"), p("<br>")]);
    expect(edits).toEqual([
      { before: [p("a")], after: [p("a"), p("+run"), p("<br>")], seq: expect.any(Number) },
    ]);
    expect(caretAt()).toEqual([element.children[2], 0]);
  });

  it("takes the place of an empty line, and is cleaned", () => {
    element.innerHTML = "<br>";
    region.append([`<div onclick="x()">b</div>`]);
    expect(edits[0].after).toEqual([p("b")]);
    expect(caretAt()).toEqual([textOf(0), 1]);
  });
});

it("reports what was typed even if making a link fails, with the caret behind it", () => {
  const original = document.execCommand;
  document.execCommand = vi.fn(() => {
    throw new Error("broken");
  });
  // The browser reports it, and it must not be lost either.
  const reported = vi.fn((event: Event) => event.preventDefault());
  window.addEventListener("error", reported);
  region.show({ blocks: [p("a")], seen: 0 });
  const text = textOf(0);
  text.data = "https://a.example ";
  caret(text, 18);
  const event = { bubbles: true, inputType: "insertText", data: " " };
  element.dispatchEvent(new InputEvent("input", event));
  window.removeEventListener("error", reported);
  document.execCommand = original;
  expect(reported).toHaveBeenCalled();
  expect(edits.map(({ after }) => after)).toEqual([[p("https://a.example ")]]);
  expect(getSelection()?.isCollapsed).toBe(true);
  expect(caretAt()).toEqual([text, 18]);
});

it("reports what was typed even if a picture cannot be looked for", () => {
  const reported = vi.fn((event: Event) => event.preventDefault());
  window.addEventListener("error", reported);
  region.show({ blocks: [p("a")], seen: 0 });
  vi.spyOn(media, "watch").mockImplementationOnce(() => {
    throw new Error("broken");
  });
  region.disconnect();
  region = connectRegion(element, (edit) => void edits.push(edit), media);
  const image = document.createElement("img");
  image.dataset.imageId = "i";
  element.children[0].append(image);
  type(textOf(0), "ab");
  window.removeEventListener("error", reported);
  expect(reported).toHaveBeenCalled();
  expect(edits.at(-1)?.after).toEqual([p('ab<img data-image-id="i">')]);
});

it("leaves headers alone that the user does not change, whatever they say", () => {
  const imported = '<div data-section-type="run">Morning run</div>';
  region.show({ blocks: [imported, p("a")], seen: 0 });
  type(textOf(1), "ab");
  expect(edits.at(-1)?.after).toEqual([imported, p("ab")]);
  type(textOf(0), "Morning runs");
  expect(edits.at(-1)?.after).toEqual([p("Morning runs"), p("ab")]);
});

it.each(['<img data-image-id="i">', "<br>"])("keeps code that holds only %s", (held) => {
  region.show({ blocks: [`<div>a<code>${held}</code></div>`], seen: 0 });
  type(textOf(0), "ab");
  expect(edits.at(-1)?.after).toEqual([`<div>ab<code>${held}</code></div>`]);
});

it("does not store code that nothing was typed into", () => {
  region.show({ blocks: [p("a")], seen: 0 });
  const code = document.createElement("code");
  code.append("\u200b");
  element.children[0].append(code);
  type(textOf(0), "ab");
  expect(edits.at(-1)?.after).toEqual([p("ab")]);
});

it("does not take the whole note for one line when marking code", () => {
  const original = document.execCommand;
  document.execCommand = vi.fn(() => true);
  region.show({ blocks: [p("a"), p("b")], seen: 0 });
  caret(element, 1);
  const key = { key: "M", ctrlKey: true, shiftKey: true, bubbles: true };
  element.dispatchEvent(new KeyboardEvent("keydown", key));
  const { calls } = vi.mocked(document.execCommand).mock;
  document.execCommand = original;
  expect(calls).toEqual([]);
});

describe("showing a note", () => {
  it("puts its blocks on the page, sanitised", () => {
    region.show({ blocks: [p("a"), `<div onclick="x()">b</div>`, "<script>x()</script>"], seen: 0 });
    expect(element.innerHTML).toBe(p("a") + p("b"));
  });

  it("leaves the page alone when nothing changed", () => {
    region.show({ blocks: [p("a")], seen: 0 });
    const node = element.firstChild;
    region.show({ blocks: [p("a")], seen: 0 });
    expect(element.firstChild).toBe(node);
  });
});

describe("typing", () => {
  it("reports what the page showed and what it shows now", () => {
    region.show({ blocks: [p("a")], seen: 0 });
    type(textOf(0), "ab");
    type(textOf(0), "abc");
    expect(edits).toEqual([
      { before: [p("a")], after: [p("ab")], seq: expect.any(Number) },
      { before: [p("ab")], after: [p("abc")], seq: edits[0].seq + 1 },
    ]);
  });

  it("has a line ready in an empty note, and does not take it for an edit", () => {
    expect(element.innerHTML).toBe("<div><br></div>");
    region.show({ blocks: [p("a")], seen: 0 });
    region.show({ blocks: [], seen: 0 });
    expect(element.innerHTML).toBe("<div><br></div>");
    expect(element.hasAttribute("data-empty")).toBe(true);
    expect(edits).toEqual([]);
  });

  it("wraps loose text in a paragraph, and escapes it", () => {
    element.replaceChildren("a < b", document.createElement("b"), document.createElement("div"));
    element.dispatchEvent(new Event("input"));
    expect(edits[0].after).toEqual([p("a &lt; b<b></b>"), "<div></div>"]);
  });

  it("does not rewrite blocks that were not touched", () => {
    const odd = `<div class="old">a&nbsp;</div>`;
    region.show({ blocks: [odd, p("b")], seen: 0 });
    type(textOf(1), "bc");
    expect(edits[0].after).toEqual([odd, p("bc")]);
  });

  it("does not store what the browser adds: styles, classes and image addresses", () => {
    element.innerHTML = `<div class="x" style="color:red">a<img data-image-id="i" src="blob:1"></div>`;
    element.dispatchEvent(new Event("input"));
    expect(edits[0].after).toEqual([`<div>a<img data-image-id="i"></div>`]);
  });
});

describe("a change from elsewhere", () => {
  beforeEach(() => region.show({ blocks: [p("a"), p("mine"), p("z")], seen: 0 }));

  it("keeps the caret in its paragraph", () => {
    const mine = textOf(1);
    caret(mine, 2);
    region.show({ blocks: [p("new"), p("a!"), p("mine"), p("z!")], seen: 0 });
    expect(element.innerHTML).toBe(p("new") + p("a!") + p("mine") + p("z!"));
    expect(caretAt()).toEqual([mine, 2]);
  });

  it("puts the caret at the same place when its own paragraph changed", () => {
    caret(textOf(1), 3);
    region.show({ blocks: [p("a"), p("mine too"), p("z")], seen: 0 });
    expect(caretAt()).toEqual([textOf(1), 3]);
  });

  it("finds its paragraph again when it changed and another came in above it", () => {
    region.show({ blocks: [p("a"), p("inserted"), p("mine too"), p("z")], seen: 0 });
    caret(textOf(2), 8);
    region.show({ blocks: [p("a"), p("one"), p("inserted"), p("mine too!"), p("z")], seen: 0 });
    expect(caretAt()).toEqual([textOf(3), 8]);
  });

  it("is not misled by a second paragraph with the same text", () => {
    const mine = textOf(1);
    caret(mine, 2);
    region.show({ blocks: [p("mine"), p("a"), p("mine"), p("z")], seen: 0 });
    expect(caretAt()).toEqual([mine, 2]);
    expect(element.children[2].firstChild).toBe(mine);
  });

  it("stays after the same words when text is added before it in the paragraph", () => {
    caret(textOf(1), 4);
    region.show({ blocks: [p("a"), p("all mine"), p("z")], seen: 0 });
    expect(caretAt()).toEqual([textOf(1), 8]);
  });

  it("does not take the caret from another place on the page", () => {
    const other = document.createElement("div");
    other.append("x");
    document.body.append(other);
    caret(other.firstChild as Text, 1);
    region.show({ blocks: [p("a")], seen: 0 });
    expect(caretAt()).toEqual([other.firstChild, 1]);
    other.remove();
  });

  it("waits until the machine has seen everything typed here", () => {
    type(textOf(1), "mine!");
    region.show({ blocks: [p("a"), p("mine"), p("theirs")], seen: 0 });
    expect(element.innerHTML).toBe(p("a") + p("mine!") + p("z"));
    region.show({ blocks: [p("a"), p("mine!"), p("theirs")], seen: edits[0].seq });
    expect(element.innerHTML).toBe(p("a") + p("mine!") + p("theirs"));
  });

  it("waits until a character is composed", () => {
    element.dispatchEvent(new CompositionEvent("compositionstart"));
    region.show({ blocks: [p("b")], seen: 0 });
    expect(element.children).toHaveLength(3);
    element.dispatchEvent(new CompositionEvent("compositionend"));
    expect(element.innerHTML).toBe(p("b"));
  });
});

it("says when it is empty, for the placeholder", () => {
  expect(element.hasAttribute("data-empty")).toBe(true);
  region.show({ blocks: [p("a")], seen: 0 });
  expect(element.hasAttribute("data-empty")).toBe(false);
  element.innerHTML = "<div><br></div>";
  element.dispatchEvent(new Event("input"));
  expect(element.hasAttribute("data-empty")).toBe(true);
});

it("stops listening when it is disconnected", () => {
  const listener = vi.fn();
  const other = document.createElement("div");
  connectRegion(other, listener, media).disconnect();
  other.append("x");
  other.dispatchEvent(new Event("input"));
  expect(listener).not.toHaveBeenCalled();
});

it("takes no marks away elsewhere if the browser has replaced the line that became code", () => {
  const original = document.execCommand;
  const commands: string[] = [];
  document.execCommand = vi.fn((command: string, _: boolean, html: string) => {
    commands.push(command);
    // The old line, with its code, is no longer in the note.
    element.innerHTML = p(html);
    return true;
  });
  region.show({ blocks: [p("<code>a</code>")], seen: 0 });
  getSelection()?.selectAllChildren(element.querySelector("code") as Element);
  const keys = { key: "m", shiftKey: true, ctrlKey: true, bubbles: true, cancelable: true };
  element.dispatchEvent(new KeyboardEvent("keydown", keys));
  document.execCommand = original;
  expect(commands).toEqual(["insertHTML"]);
  expect(element.innerHTML).toBe(p("a"));
});

describe("images", () => {
  // Not in the order in which the page would write it, as in notes from elsewhere.
  const image = `<div><img alt="a" data-image-id="i" width="40" height="30" class="old"></div>`;
  const picture = (): Shown => ({
    _tag: "Picture",
    blob: new Blob(["x"], { type: "image/png" }),
    notKept: null,
  });
  const onPage = () => element.querySelector("img") as HTMLImageElement;
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => "blob:one");
    URL.revokeObjectURL = vi.fn();
  });

  it("keep their space until the picture is there", () => {
    region.show({ blocks: [image], seen: 0 });
    expect(onPage().dataset.state).toBe("Loading");
    expect(decodeURIComponent(onPage().src)).toContain('width="40" height="30"');
    watching.get("i")?.({ _tag: "Missing" });
    expect(onPage().title).toBe("Not on this device yet");
    watching.get("i")?.(picture());
    expect(onPage().getAttribute("src")).toBe("blob:one");
    expect(onPage().hasAttribute("title")).toBe(false);
  });

  it("are stored without the picture, and exactly as before", () => {
    region.show({ blocks: [image, p("a")], seen: 0 });
    watching.get("i")?.(picture());
    type(textOf(1), "ab");
    expect(edits).toEqual([
      { before: [image, p("a")], after: [image, p("ab")], seq: expect.any(Number) },
    ]);
  });

  it("stay on the page when something else changes", () => {
    region.show({ blocks: [image], seen: 0 });
    watching.get("i")?.(picture());
    const before = onPage();
    region.show({ blocks: [p("new"), image], seen: 0 });
    expect(onPage()).toBe(before);
    expect(before.getAttribute("src")).toBe("blob:one");
  });

  // A pull to another note, and Backspace in an entry, go by this.
  it("are text to the rest of the app, also without a word beside them", () => {
    region.show({ blocks: [image], seen: 0 });
    expect(element.hasAttribute("data-empty")).toBe(false);
    region.show({ blocks: [p("<br>")], seen: 0 });
    expect(element.hasAttribute("data-empty")).toBe(true);
  });

  it("say so if the browser cannot show them", () => {
    region.show({ blocks: [image], seen: 0 });
    watching.get("i")?.(picture());
    onPage().dispatchEvent(new Event("error"));
    expect(onPage().title).toBe("Failed to load image");
    expect(edits).toEqual([]);
  });

  it("are let go of with the region", () => {
    region.show({ blocks: [image], seen: 0 });
    watching.get("i")?.(picture());
    region.disconnect();
    expect(watching.size).toBe(0);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:one");
  });

  const paste = (html: string, names: string[]) => {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    const added = names.map((name) => new File(["x"], name));
    Object.assign(event, { clipboardData: { files: added, getData: (type: string) => (type === "text/html" ? html : "") } });
    element.dispatchEvent(event);
  };

  it("are taken from pasted files, with the place of the caret", () => {
    document.execCommand = vi.fn();
    region.show({ blocks: [p("a"), p("b")], seen: 0 });
    caret(textOf(1), 1);
    paste("", ["photo.png"]);
    // A browser gives a copied picture both ways. A copied table is text first.
    paste('<img src="https://a.example/x.png">', ["x.png"]);
    // Word and Excel add a picture of the text itself.
    paste("<p>cell</p>", ["table.png"]);
    const place = { index: 1, block: p("b") };
    expect(files).toEqual([[["photo.png"], place], [["x.png"], place]]);
    expect(document.execCommand).toHaveBeenCalledExactlyOnceWith("insertHTML", false, "<p>cell</p>");
  });

  it("are taken together with the text around them", () => {
    document.execCommand = vi.fn();
    region.show({ blocks: [p("a")], seen: 0 });
    caret(textOf(0), 1);
    paste('<p>caption</p><img src="https://a.example/x.png">', ["x.png"]);
    expect(document.execCommand).toHaveBeenCalledExactlyOnceWith("insertHTML", false, "<p>caption</p>");
    expect(files).toEqual([[["x.png"], { index: 0, block: p("a") }]]);
  });

  it("with an odd id or none do no harm, and are not looked for", () => {
    const odd = ['<div><img data-image-id=""></div>', '<div><img data-image-id="../x y"></div>'];
    region.show({ blocks: [...odd, p("a")], seen: 0 });
    expect([...watching.keys()]).toEqual([]);
    const titles = [...element.querySelectorAll("img")].map(({ title }) => title);
    expect(titles).toEqual(["Failed to load image", "Failed to load image"]);
    type(textOf(2), "ab");
    expect(edits.at(-1)?.after).toEqual([...odd, p("ab")]);
  });
});
