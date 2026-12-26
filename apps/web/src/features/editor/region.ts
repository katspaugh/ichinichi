import { isBlank } from "@ichinichi/core";
import type { Blocks } from "./entries";
import { sanitize } from "./html";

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
  readonly disconnect: () => void;
}

/** The stored form of a block on the page, valid while the page still shows `html`. */
const origins = new WeakMap<Node, { readonly html: string; readonly block: string }>();
let edits = 0;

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

/** Remembers where the caret is. The returned function puts it back. */
function getCaret(element: HTMLElement): (() => void) | null {
  const selection = element.ownerDocument.getSelection();
  if (!selection?.anchorNode || !selection.focusNode) return null;
  const ends = [
    [selection.anchorNode, selection.anchorOffset],
    [selection.focusNode, selection.focusOffset],
  ] as const;
  if (!ends.every(([node]) => element.contains(node))) return null;
  const places = ends.map(([node, offset]) => ({ node, offset, path: pathTo(element, node) }));
  return () => {
    const [anchor, focus] = places.map(({ node, offset, path }) => {
      const at = node.isConnected ? node : follow(element, path);
      const length = at instanceof Text ? at.length : at.childNodes.length;
      return [at, Math.min(offset, length)] as const;
    });
    selection.setBaseAndExtent(...anchor, ...focus);
  };
}

function pathTo(element: HTMLElement, node: Node): number[] {
  const path: number[] = [];
  for (let at = node; at !== element && at.parentNode; at = at.parentNode) {
    path.unshift([...at.parentNode.childNodes].indexOf(at as ChildNode));
  }
  return path;
}

function follow(element: HTMLElement, path: number[]): Node {
  let at: Node = element;
  for (const index of path) {
    if (at.childNodes.length === 0) break;
    at = at.childNodes[Math.min(index, at.childNodes.length - 1)];
  }
  return at;
}

const same = (a: Blocks, b: Blocks) => a.length === b.length && a.every((one, i) => one === b[i]);

/**
 * Connects an editable element to the editor machine. The browser changes the
 * page as the user types; the machine decides what the text is. A change from
 * elsewhere replaces only the blocks that differ, so the caret stays.
 */
export function connectRegion(element: HTMLElement, onEdit: (edit: RegionEdit) => void): Region {
  let shown: Blocks = [];
  let latest: RegionValue = { blocks: [], seen: 0 };
  let sent = 0;
  let isComposing = false;
  const listeners = new AbortController();
  const { signal } = listeners;

  // Lets the style sheet show the placeholder.
  const markEmpty = () => element.toggleAttribute("data-empty", isBlank(shown));

  function update() {
    // Older than the page, or in the middle of a character: a later one will come.
    if (isComposing || latest.seen < sent || same(latest.blocks, shown)) return;
    const caret = getCaret(element);
    wrapLooseText(element);
    const spare = new Map<string, Node[]>();
    for (const node of element.children) {
      const block = blockOf(node as HTMLElement);
      spare.set(block, [...(spare.get(block) ?? []), node]);
    }
    element.replaceChildren(
      ...latest.blocks.flatMap((block) => {
        const known = spare.get(block)?.shift();
        return known ? [known] : render(block);
      }),
    );
    shown = latest.blocks;
    markEmpty();
    caret?.();
  }

  const edited = () => {
    const after = read(element);
    if (same(after, shown)) return;
    sent = ++edits;
    onEdit({ before: shown, after, seq: sent });
    shown = after;
    markEmpty();
  };

  /** Pasted text is cleaned before it reaches the page. */
  const paste = (event: ClipboardEvent) => {
    const html = event.clipboardData?.getData("text/html");
    if (!html && !event.clipboardData?.files.length) return;
    event.preventDefault();
    if (!html) return;
    const box = document.createElement("div");
    box.append(sanitize(html));
    // The only way to insert that the browser can undo.
    document.execCommand("insertHTML", false, box.innerHTML);
  };
  const drop = (event: DragEvent) => {
    if (event.dataTransfer?.files.length) event.preventDefault();
  };

  markEmpty();
  element.addEventListener("input", edited, { signal });
  element.addEventListener("paste", paste, { signal });
  element.addEventListener("drop", drop, { signal });
  element.addEventListener("compositionstart", () => void (isComposing = true), { signal });
  element.addEventListener(
    "compositionend",
    () => {
      isComposing = false;
      edited();
      update();
    },
    { signal },
  );

  return {
    show: (value) => {
      latest = value;
      update();
    },
    disconnect: () => listeners.abort(),
  };
}
