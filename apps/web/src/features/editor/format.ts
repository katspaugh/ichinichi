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
  isPressed = getSelection()?.isCollapsed ?? false;
}

/** The browser's commands, and the elements that show their marks. */
const marks = [
  ["bold", "b, strong"],
  ["italic", "i, em"],
  ["underline", "u"],
  ["strikeThrough", "s, strike, del"],
] as const;
/** Whether the keys for a mark were pressed and nothing was typed since. */
let isPressed = false;
let unwanted: ReadonlyArray<(typeof marks)[number]> = [];

/** Before an input: remembers which marks the browser says the next text will not have. */
export function expectMarks(inputType: string) {
  const isText = inputType === "insertText" || inputType === "insertCompositionText";
  if (isText && isPressed) {
    unwanted = marks.filter(([command]) => !document.queryCommandState(command));
  } else if (inputType !== "insertCompositionText") {
    // An input method replaces its text several times until it is done.
    unwanted = [];
  }
  isPressed = false;
}

/**
 * Takes such marks off the text that was typed. In Firefox, one that was switched off
 * comes back if another is switched on before anything is typed.
 */
export function removeUnwantedMarks(typed: string | null) {
  const candidates = unwanted;
  unwanted = [];
  const selection = getSelection();
  if (!typed || !selection?.isCollapsed) return;
  const { focusNode, focusOffset } = selection;
  if (!(focusNode instanceof Text) || focusOffset < typed.length) return;
  const wrong = candidates.filter(([, elements]) => focusNode.parentElement?.closest(elements));
  if (wrong.length === 0) return;
  selection.setBaseAndExtent(focusNode, focusOffset - typed.length, focusNode, focusOffset);
  for (const [command] of wrong) document.execCommand(command);
  selection.collapseToEnd();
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
