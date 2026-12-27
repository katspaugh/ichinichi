import { isBlank } from "@ichinichi/core";
import { charactersBefore, placeAfter } from "./caret";
import type { Blocks } from "./entries";
import { FILLER, format, typeMarked } from "./format";
import { sanitize } from "./html";
import { linkAddresses, openLink } from "./links";
import type { Place } from "./machine";
import { match } from "./match";
import { showPictures, type WatchImage } from "./pictures";
import { beginSection, colourSections, renameSections } from "./sections";

export interface RegionEdit {
  readonly before: Blocks;
  readonly after: Blocks;
  /** Rises with every edit on the page, across all regions. */
  readonly seq: number;
}

export interface RegionValue {
  readonly blocks: Blocks;
  /** The last edit that `blocks` includes. */
  readonly seen: number;
}

export interface Region {
  readonly show: (value: RegionValue) => void;
  /** Adds to the end what the user would else have typed, and puts the caret there. */
  readonly append: (blocks: Blocks) => void;
  /** The line with the caret, as a place for images. Null if the caret is elsewhere. */
  readonly place: () => Place | null;
  readonly disconnect: () => void;
}

export interface Media {
  readonly watch: WatchImage;
  /** The user has pasted or dropped files. */
  readonly onFiles: (files: ReadonlyArray<File>, place: Place | null) => void;
}

/** The stored form of a block on the page, valid while the page still shows `html`. */
const origins = new WeakMap<Node, { readonly html: string; readonly block: string }>();
let edits = 0;
/** Every WebKit calls itself 605.1.15, and Chromium 537.36. */
const isWebKit = () => navigator.userAgent.includes("AppleWebKit/605");
/** Marks text dragged out of a note, which is clean. No other page can know the value. */
const OWN_DRAG = "application/x-ichinichi-drag";
let ownDrag = "";

/** Is something dragged from one place in the notes to another? */
export const isOwnDrag = (data: DataTransfer | null) =>
  ownDrag !== "" && data?.getData(OWN_DRAG) === ownDrag;

function markOwnDrag(event: DragEvent) {
  ownDrag = crypto.randomUUID();
  event.dataTransfer?.setData(OWN_DRAG, ownDrag);
}

/** The place in the text at a point of the window. Safari has only the older function. */
function placeAt(x: number, y: number): readonly [Node, number] | null {
  if (document.caretPositionFromPoint) {
    const at = document.caretPositionFromPoint(x, y);
    return at && [at.offsetNode, at.offset];
  }
  const range = document.caretRangeFromPoint(x, y);
  return range && [range.startContainer, range.startOffset];
}

const isBlock = (node: Node): node is HTMLElement =>
  node instanceof HTMLElement && /^(DIV|P|H[1-6]|HR|BLOCKQUOTE)$/.test(node.tagName);

/** Puts text that lies directly in the region into paragraphs. */
function wrapLooseText(element: HTMLElement) {
  if ([...element.childNodes].every(isBlock)) return;
  const caret = getCaret(element);
  let paragraph: HTMLElement | null = null;
  for (const node of [...element.childNodes]) {
    if (isBlock(node)) {
      paragraph = null;
    } else {
      if (!paragraph) {
        paragraph = document.createElement("div");
        node.before(paragraph);
      }
      paragraph.append(node);
    }
  }
  caret?.();
}

function blockOf(node: HTMLElement): string {
  const html = node.outerHTML;
  const origin = origins.get(node);
  if (origin?.html === html) return origin.block;
  const box = document.createElement("div");
  box.append(sanitize(html));
  for (const code of box.querySelectorAll("code")) {
    const first = code.firstChild;
    if (first instanceof Text && first.data.startsWith(FILLER)) first.deleteData(0, FILLER.length);
    // A picture or a break in it is content, too.
    if (!code.textContent && !code.firstElementChild) code.remove();
  }
  return box.innerHTML;
}

/** The blocks a region shows. Text between blocks counts as a paragraph. */
function read(element: HTMLElement): Blocks {
  const box = [...element.childNodes].every(isBlock)
    ? element
    : (element.cloneNode(true) as HTMLElement);
  if (box !== element) wrapLooseText(box);
  return [...box.children].map((node) => blockOf(node as HTMLElement));
}

function render(block: string): Node[] {
  const nodes = [...sanitize(block).childNodes];
  if (nodes.length === 1 && isBlock(nodes[0])) {
    origins.set(nodes[0], { html: nodes[0].outerHTML, block });
  }
  return nodes;
}

/** How many characters two texts share at their start and at their end. */
function shared(a: string, b: string): readonly [start: number, end: number] {
  const most = Math.min(a.length, b.length);
  let start = 0;
  while (start < most && a[start] === b[start]) start++;
  let end = 0;
  while (end < most - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  return [start, end];
}

/**
 * Remembers where the caret is. The returned function puts it back. If the
 * paragraph was replaced meanwhile, it looks between the same neighbours for the
 * one that is most like it, and goes after the same words.
 */
function getCaret(element: HTMLElement): (() => void) | null {
  const selection = element.ownerDocument.getSelection();
  if (!selection?.anchorNode || !selection.focusNode) return null;
  const ends = [
    [selection.anchorNode, selection.anchorOffset],
    [selection.focusNode, selection.focusOffset],
  ] as const;
  if (!ends.every(([node]) => element.contains(node))) return null;
  const old = [...element.childNodes];
  const places = ends.map(([node, offset]) => {
    const index = old.findIndex((block) => block.contains(node));
    const text = old[index]?.textContent ?? "";
    const before = index < 0 ? 0 : charactersBefore(old[index], node, offset);
    return { node, offset, index, text, before };
  });

  const find = ({ node, offset, index, text, before }: (typeof places)[number]) => {
    if (node.isConnected) {
      const length = node instanceof Text ? node.length : node.childNodes.length;
      return [node, Math.min(offset, length)] as const;
    }
    const isStill = (block: ChildNode) => block.parentNode === element;
    const above = old.slice(0, index).reverse().find(isStill);
    const below = old.slice(index + 1).find(isStill);
    const now = [...element.childNodes];
    const between = now.slice(above ? now.indexOf(above) + 1 : 0, below && now.indexOf(below));
    const best = between
      .map((block) => ({ block, same: shared(text, block.textContent ?? "") }))
      .reduce<{ block: ChildNode; same: readonly [number, number] } | null>(
        (one, other) =>
          one && one.same[0] + one.same[1] >= other.same[0] + other.same[1] ? one : other,
        null,
      );
    if (!best) {
      const near = above ?? below;
      if (!near) return [element, 0] as const;
      return placeAfter(near, above ? (above.textContent ?? "").length : 0);
    }
    const [start, end] = best.same;
    const length = (best.block.textContent ?? "").length;
    const fromEnd = text.length - before;
    if (before <= start) return placeAfter(best.block, before);
    return placeAfter(best.block, fromEnd <= end ? length - fromEnd : start);
  };
  return () => {
    const [anchor, focus] = places.map(find);
    selection.setBaseAndExtent(...anchor, ...focus);
  };
}

const same = (a: Blocks, b: Blocks) => a.length === b.length && a.every((one, i) => one === b[i]);

/**
 * Connects an editable element to the editor machine. The browser changes the
 * page as the user types; the machine decides what the text is. A change from
 * elsewhere replaces only the blocks that differ, so the caret stays.
 */
export function connectRegion(
  element: HTMLElement,
  onEdit: (edit: RegionEdit) => void,
  { watch, onFiles }: Media,
): Region {
  let shown: Blocks = [];
  let latest: RegionValue = { blocks: [], seen: 0 };
  let sent = 0;
  let isComposing = false;
  const listeners = new AbortController();
  const { signal } = listeners;

  // Lets the style sheet show the placeholder.
  const markEmpty = () => element.toggleAttribute("data-empty", isBlank(shown));

  /**
   * Gives an empty region the line that the first letter goes into. Without it, the
   * letter had to be moved into one, and after that Firefox could not redo anything.
   * Not in WebKit, where undoing a link in such a line takes back all of its text.
   */
  const beginLine = () => {
    if (element.hasChildNodes() || isWebKit()) return;
    const line = document.createElement("div");
    line.append(document.createElement("br"));
    element.append(line);
    if (getSelection()?.focusNode === element) getSelection()?.collapse(line, 0);
  };

  /** A picture on the page is not an edit, so the block still stands for the stored one. */
  const pictures = showPictures(element, watch, (image, make) => {
    const node = [...element.children].find((child) => child.contains(image));
    const origin = node && origins.get(node);
    const isKnown = origin?.html === node?.outerHTML;
    make();
    if (node && origin && isKnown) origins.set(node, { ...origin, html: node.outerHTML });
  });

  const place = (): Place | null => {
    const at = getSelection()?.focusNode;
    if (!at || !element.contains(at)) return null;
    wrapLooseText(element);
    const index = [...element.children].findIndex((child) => child.contains(at));
    return index < 0 ? null : { index, block: blockOf(element.children[index] as HTMLElement) };
  };

  function update() {
    // Older than the page, or in the middle of a character: a later one will come.
    if (isComposing || latest.seen < sent || same(latest.blocks, shown)) return;
    const caret = getCaret(element);
    wrapLooseText(element);
    const nodes = [...element.children] as HTMLElement[];
    const kept = new Map<number, Node>();
    match(nodes.map(blockOf), latest.blocks).forEach((place, index) => {
      if (place >= 0) kept.set(place, nodes[index]);
    });
    element.replaceChildren(
      ...latest.blocks.flatMap((block, place) => kept.get(place) ?? render(block)),
    );
    shown = latest.blocks;
    beginLine();
    markEmpty();
    colourSections(element);
    pictures.update();
    caret?.();
  }

  const edited = () => {
    const after = read(element);
    if (!same(after, shown)) {
      sent = ++edits;
      onEdit({ before: shown, after, seq: sent });
      shown = after;
    }
    // Only now: if one of these fails, what the user typed is not lost.
    markEmpty();
    colourSections(element);
    pictures.update();
  };

  /** What the user did may complete an address or the name of a section. */
  let isTidying = false;
  const tidy = (inputType: string, typed: string | null) => {
    isTidying = true;
    try {
      wrapLooseText(element);
      renameSections(element);
      linkAddresses(element, inputType, typed);
    } finally {
      isTidying = false;
    }
  };
  const input = (event: Event) => {
    // Making a link is an input of its own.
    if (isTidying) return;
    const { inputType = "", data = null, dataTransfer = null } =
      event instanceof InputEvent ? event : {};
    try {
      if (!isComposing && !inputType.startsWith("history")) {
        tidy(inputType, data ?? dataTransfer?.getData("text/plain") ?? null);
      }
    } finally {
      // Whatever happens, what the user typed counts.
      edited();
    }
  };
  const beforeInput = (event: InputEvent) => {
    if (isTidying) return;
    typeMarked(event);
    if (event.inputType !== "insertParagraph" && event.inputType !== "insertLineBreak") return;
    wrapLooseText(element);
    isTidying = true;
    try {
      if (!beginSection(element)) return;
      event.preventDefault();
    } finally {
      isTidying = false;
    }
    edited();
  };

  /**
   * What is pasted or dropped from elsewhere. Its HTML is cleaned before it reaches the
   * page, and loses its pictures then, so their files count. If it had none, a file is
   * a picture of the text itself, as from Word and Excel, and nothing is lost without it.
   */
  function insert(data: DataTransfer | null) {
    const html = data?.getData("text/html") ?? "";
    const box = document.createElement("div");
    box.append(sanitize(html));
    const files = [...(data?.files ?? [])];
    const hasText = !isBlank([box.innerHTML]);
    // The only way to insert that the browser can undo.
    if (hasText || files.length === 0) document.execCommand("insertHTML", false, box.innerHTML);
    if (files.length > 0 && (!hasText || /<img\b(?![^>]*\bdata-image-id=)/i.test(html))) {
      onFiles(files, place());
    }
  }
  const isPlain = (data: DataTransfer | null) =>
    !data?.files.length && !data?.getData("text/html");
  const paste = (event: ClipboardEvent) => {
    if (isPlain(event.clipboardData)) return;
    event.preventDefault();
    insert(event.clipboardData);
  };
  const drop = (event: DragEvent) => {
    // The browser itself moves things from one place in the notes to another.
    const { dataTransfer } = event;
    if (isOwnDrag(dataTransfer)) return;
    if (isPlain(dataTransfer)) return;
    event.preventDefault();
    element.focus();
    const at = placeAt(event.clientX, event.clientY);
    if (at && element.contains(at[0])) getSelection()?.collapse(...at);
    insert(dataTransfer);
  };

  beginLine();
  markEmpty();
  element.addEventListener("input", input, { signal });
  element.addEventListener("beforeinput", beforeInput, { signal });
  element.addEventListener("click", openLink, { signal });
  element.addEventListener("keydown", format, { signal });
  element.addEventListener("paste", paste, { signal });
  element.addEventListener("drop", drop, { signal });
  element.addEventListener("dragstart", markOwnDrag, { signal });
  element.addEventListener("compositionstart", () => void (isComposing = true), { signal });
  element.addEventListener(
    "compositionend",
    ({ data }) => {
      isComposing = false;
      try {
        tidy("insertText", data);
      } finally {
        edited();
        update();
      }
    },
    { signal },
  );

  return {
    show: (value) => {
      latest = value;
      update();
    },
    append: (blocks) => {
      if (isBlank(read(element))) element.replaceChildren();
      else wrapLooseText(element);
      element.append(sanitize(blocks.join("")));
      element.focus();
      const last = element.lastChild;
      if (last) getSelection()?.collapse(...placeAfter(last, last.textContent?.length ?? 0));
      edited();
    },
    place,
    disconnect: () => {
      listeners.abort();
      pictures.disconnect();
    },
  };
}
