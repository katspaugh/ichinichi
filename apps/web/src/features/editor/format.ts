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

/** Uses the browser's own commands, because only those can be undone. */
function toggleCode() {
  const selection = getSelection();
  if (!selection?.rangeCount) return;
  const range = selection.getRangeAt(0);
  const { commonAncestorContainer } = range;
  const around =
    commonAncestorContainer instanceof Element
      ? commonAncestorContainer
      : commonAncestorContainer.parentElement;
  const known = around?.closest("code");
  if (known) selection.selectAllChildren(known);
  const selected = range.cloneContents();
  if (known || selected.querySelector("code")) {
    document.execCommand("removeFormat");
    return;
  }
  // Only the text goes into the code, so there must be nothing else to lose.
  const line = around?.closest("div, p, h1, h2, h3, h4, h5, h6, blockquote");
  if (!line || selected.querySelector("div, p, br, img, a")) return;

  // Chromium drops the mark when it inserts into a part of a line, but not into a whole one.
  const start = charactersBefore(line, range.startContainer, range.startOffset);
  // A caret cannot stand in an empty element, so there is a character without width.
  const text = range.toString() || "\u200b";
  const box = line.cloneNode(true);
  const inBox = document.createRange();
  inBox.setStart(...placeAfter(box, start));
  inBox.setEnd(...placeAfter(box, start + range.toString().length));
  inBox.deleteContents();
  const code = document.createElement("code");
  code.textContent = text;
  inBox.insertNode(code);
  selection.selectAllChildren(line);
  const html = (box as Element).innerHTML;
  document.execCommand("insertHTML", false, html);
  const now = line.isConnected ? line : getSelection()?.anchorNode;
  if (now) selection.collapse(...placeAfter(now, start + text.length));
}
