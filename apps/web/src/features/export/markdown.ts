import { dayParts, type Day } from "@ichinichi/core";
import TurndownService from "turndown";

const pad = (value: number, width: number) => String(value).padStart(width, "0");

/** The name of a day's file, without its ending. Sorts by date. */
export function fileOf(day: Day): string {
  const { year, month, day: date } = dayParts(day);
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(date, 2)}`;
}

export interface ImageInNote {
  readonly id: string;
  /** As in "image/jpeg". May be empty. */
  readonly type: string;
  readonly name: string;
}

const isImage = (node: Node): node is Element =>
  node.nodeName === "IMG" && (node as Element).hasAttribute("data-image-id");

/** One line, with nothing in it that would end the name early. */
const inBrackets = (name: string) => name.replace(/\s+/g, " ").replace(/[\\[\]]/g, "\\$&");

/**
 * The Markdown of a note, as the old app exports it. `pathOf` says where an image is
 * in the archive. One without a path only leaves a comment, like all did before.
 */
export function toMarkdown(
  blocks: ReadonlyArray<string>,
  pathOf: (image: ImageInNote) => string | null,
): string {
  const turndown = new TurndownService({ headingStyle: "atx", hr: "---", bulletListMarker: "-" });
  turndown.addRule("time", {
    filter: (node) => node.nodeName === "HR" && node.hasAttribute("data-timestamp"),
    replacement: (_, node) => {
      const label = (node as Element).getAttribute("data-label");
      return label ? `\n\n---\n<!-- time: ${label} -->\n\n` : "\n\n---\n\n";
    },
  });
  turndown.addRule("section", {
    filter: (node) => node.hasAttribute("data-section-type"),
    replacement: (content) => `\n\n## ${content.trim()}\n\n`,
  });
  turndown.addRule("image", {
    filter: isImage,
    replacement: (_, node) => {
      if (!isImage(node)) return "";
      const read = (attribute: string) => node.getAttribute(attribute) ?? "";
      const image = {
        id: read("data-image-id"),
        type: read("data-image-type"),
        name: read("alt"),
      };
      const path = pathOf(image);
      return path === null ? `<!-- image: ${image.id} -->` : `![${inBrackets(image.name)}](${path})`;
    },
  });
  return turndown.turndown(blocks.join("")).trim();
}
