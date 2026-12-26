const isBlock = (node: Node) => /^(DIV|P|H[1-6]|HR|BLOCKQUOTE)$/.test(node.nodeName);

/** Parsed without running scripts or loading images. */
const parse = (html: string): HTMLElement =>
  new DOMParser().parseFromString(`<!doctype html><body>${html}`, "text/html").body;

/**
 * Splits a note of the old app into blocks as the new editor stores them: text
 * between blocks becomes a paragraph. Not sanitised, because the app does that
 * whenever it shows a note.
 */
export function toBlocks(html: string): string[] {
  const body = parse(html);
  // Left behind when the browser was closed during an upload. There is no image.
  for (const image of body.querySelectorAll('img[data-image-id="uploading"]')) image.remove();
  const blocks: string[] = [];
  let paragraph: HTMLElement | null = null;
  const endParagraph = () => {
    if (paragraph && (paragraph.children.length > 0 || paragraph.textContent?.trim())) {
      blocks.push(paragraph.outerHTML);
    }
    paragraph = null;
  };
  for (const node of [...body.childNodes]) {
    if (isBlock(node)) {
      endParagraph();
      blocks.push((node as Element).outerHTML);
    } else {
      paragraph ??= body.ownerDocument.createElement("div");
      paragraph.append(node);
    }
  }
  endParagraph();
  return blocks;
}

/** What the new app stores on an image in a note, besides the text around it. */
export interface NewImage {
  readonly id: string;
  /** Null if the old app has lost it. */
  readonly details: {
    readonly name: string;
    readonly type: string;
    readonly width: number;
    readonly height: number;
  } | null;
}

const images = (body: HTMLElement) => [...body.querySelectorAll("img[data-image-id]")];

/** Ids of the images in a note, each once. */
export const imageIds = (blocks: ReadonlyArray<string>): string[] => [
  ...new Set(
    images(parse(blocks.join(""))).map((image) => image.getAttribute("data-image-id") ?? ""),
  ),
];

/** Points the images in a note at their new ids. */
export function withImages(
  blocks: ReadonlyArray<string>,
  found: ReadonlyMap<string, NewImage>,
): string[] {
  return blocks.map((block) => {
    const body = parse(block);
    for (const image of images(body)) {
      const target = found.get(image.getAttribute("data-image-id") ?? "");
      if (!target) continue;
      image.setAttribute("data-image-id", target.id);
      if (!target.details) continue;
      const { name, type, width, height } = target.details;
      image.setAttribute("data-image-type", type);
      if (!image.getAttribute("alt")) image.setAttribute("alt", name);
      if (width > 0 && height > 0 && !image.hasAttribute("width")) {
        image.setAttribute("width", String(width));
        image.setAttribute("height", String(height));
      }
    }
    return body.innerHTML;
  });
}
