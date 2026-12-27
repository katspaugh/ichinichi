import { charactersBefore, placeAfter } from "./caret";

/** Not every browser does the first three by itself. */
const formats: Readonly<Record<string, () => void>> = {
  b: () => document.execCommand("bold"),
  i: () => document.execCommand("italic"),
  u: () => document.execCommand("underline"),
  "shift+x": () => document.execCommand("strikeThrough"),
  "shift+m": toggleCode,
};

/** Marks the selection, or what is typed next, when the user presses the keys for it. */
export function format(event: KeyboardEvent) {
  if (event.altKey || !(event.metaKey || event.ctrlKey)) return;
  const mark = formats[(event.shiftKey ? "shift+" : "") + event.key.toLowerCase()];
  if (!mark) return;
  event.preventDefault();
  mark();
}

/** The browser's commands, and the elements that show their marks. */
const marks = [
  ["bold", "b, strong", "b"],
  ["italic", "i, em", "i"],
  ["underline", "u", "u"],
  ["strikeThrough", "s, strike, del", "strike"],
] as const;

/**
 * Before text is typed. At the end of a mark that was switched off, Firefox would write
 * it inside that mark if another one is on. As HTML it gets the right marks, and undoing
 * it never shows the wrong ones.
 */
export function typeMarked(event: InputEvent) {
  const { data, inputType } = event;
  if (inputType !== "insertText" || !data || !navigator.userAgent.includes("Firefox/")) return;
  const selection = getSelection();
  const node = selection?.focusNode;
  if (!node || !selection.isCollapsed) return;
  const around = node instanceof Element ? node : node.parentElement;
  const isOn = ([command]: (typeof marks)[number]) => document.queryCommandState(command);
  const on = marks.filter(isOn);
  const isInsideOther = marks.some((mark) => !isOn(mark) && around?.closest(mark[1]));
  if (on.length === 0 || !isInsideOther) return;
  event.preventDefault();
  const box = document.createElement("div");
  let inner: Element = box;
  for (const [, , name] of on) {
    inner = inner.appendChild(document.createElement(name));
  }
  inner.textContent = data;
  document.execCommand("insertHTML", false, box.innerHTML);
}

const LINES = "div, p, h1, h2, h3, h4, h5, h6, blockquote";
/** A caret cannot stand in an empty element, so new code begins with this. It has no width. */
export const FILLER = "\u200b";

/** The same place in a copy of `original`. */
function placeIn(copy: Node, original: Node, node: Node, offset: number): readonly [Node, number] {
  if (node === original) return [copy, offset];
  const parent = node.parentNode as Node;
  const [found] = placeIn(copy, original, parent, 0);
  return [found.childNodes[[...parent.childNodes].indexOf(node as ChildNode)], offset];
}

const lineAt = (node: Node | null) =>
  (node instanceof Element ? node : node?.parentElement)?.closest(LINES);

/** Marks the selection as code, or takes the marks away that it touches. */
function toggleCode() {
  const selection = getSelection();
  if (!selection?.rangeCount) return;
  const range = selection.getRangeAt(0);
  const { startContainer, endContainer } = range;
  const line = lineAt(range.commonAncestorContainer);
  // A header is only its name, and code cannot go over several lines.
  if (!line || line.hasAttribute("data-section-type")) return;
  if (range.cloneContents().querySelector(LINES)) return;
  // The caret can also stand between the lines, and then this is the whole note.
  if (line.querySelector(LINES)) return;

  let start = charactersBefore(line, startContainer, range.startOffset);
  let end = charactersBefore(line, endContainer, range.endOffset);
  const copy = line.cloneNode(true) as Element;
  const copies = copy.querySelectorAll("code");
  const touched = [...line.querySelectorAll("code")].flatMap((code, index) =>
    range.intersectsNode(code) ? [copies[index]] : [],
  );
  if (touched.length > 0) {
    for (const code of touched) {
      const first = code.firstChild;
      if (first instanceof Text && first.data.startsWith(FILLER)) {
        const before = charactersBefore(copy, code, 0);
        if (start > before) start--;
        if (end > before) end--;
        first.deleteData(0, FILLER.length);
      }
      code.replaceWith(...code.childNodes);
    }
  } else {
    const code = document.createElement("code");
    const inCopy = document.createRange();
    inCopy.setStart(...placeIn(copy, line, startContainer, range.startOffset));
    inCopy.setEnd(...placeIn(copy, line, endContainer, range.endOffset));
    if (range.collapsed) end += FILLER.length;
    code.append(range.collapsed ? FILLER : inCopy.extractContents());
    inCopy.insertNode(code);
    start = end;
  }

  // Only the browser's own commands can be undone. Chromium drops `<code>` when it
  // inserts into a part of a line, but not into a whole one.
  selection.selectAllChildren(line);
  document.execCommand("insertHTML", false, copy.innerHTML);
  const isLeft = () =>
    line.querySelectorAll("code").length > copy.querySelectorAll("code").length;
  if (line.isConnected && isLeft()) {
    // Chromium and WebKit put it inside the old code if there is nothing else in the
    // line. This takes that away, but other marks with it.
    selection.selectAllChildren(line);
    document.execCommand("removeFormat");
    if (line.innerHTML !== copy.innerHTML) {
      selection.selectAllChildren(line);
      document.execCommand("insertHTML", false, copy.innerHTML);
    }
  }
  const now = line.isConnected ? line : lineAt(selection.anchorNode);
  if (now) selection.setBaseAndExtent(...placeAfter(now, start), ...placeAfter(now, end));
}
