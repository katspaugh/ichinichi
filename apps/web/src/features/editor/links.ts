import { charactersBefore, placeAfter } from "./caret";

interface Address {
  readonly start: number;
  readonly end: number;
  /** Where the punctuation after it ends, which is not a part of it. */
  readonly until: number;
  readonly href: string;
}

/** `URL.canParse` is missing before Safari 17. */
function parse(address: string): URL | null {
  try {
    return new URL(address);
  } catch {
    return null;
  }
}

const Candidate = /(?<![\p{L}\p{N}_@./-])(?:https?:\/\/|www\.)[^\s<>"']+/giu;

/** Leaves out punctuation that ends the sentence, and a bracket that began before. */
function trimmed(text: string): string {
  let end = text.length;
  const count = (sign: string) => text.slice(0, end).split(sign).length - 1;
  while (end > 0) {
    const last = text[end - 1];
    const isLoose = last === ")" && count(")") > count("(");
    if (!isLoose && !".,;:!?".includes(last)) break;
    end--;
  }
  return text.slice(0, end);
}

export function findAddresses(text: string): Address[] {
  return [...text.matchAll(Candidate)].flatMap(({ index: start, 0: found }) => {
    const address = trimmed(found);
    const href = /^www\./i.test(address) ? `https://${address}` : address;
    if (/^www\.?$/i.test(address) || !parse(href)) return [];
    return [{ start, end: start + address.length, until: start + found.length, href }];
  });
}

/** Sites with an icon of their own, which `content.module.css` draws. */
const icons: Readonly<Record<string, ReadonlyArray<string>>> = {
  youtube: ["youtube.com", "youtu.be"],
  twitter: ["twitter.com"],
  x: ["x.com"],
  github: ["github.com"],
  reddit: ["reddit.com"],
  wikipedia: ["wikipedia.org"],
  stackoverflow: ["stackoverflow.com", "stackexchange.com"],
  google: ["google.com"],
  linkedin: ["linkedin.com"],
  instagram: ["instagram.com"],
  facebook: ["facebook.com", "fb.com"],
  hackernews: ["news.ycombinator.com"],
  discord: ["discord.com", "discord.gg"],
  slack: ["slack.com"],
  notion: ["notion.so", "notion.site"],
  figma: ["figma.com"],
};

export function iconOf(href: string): string | null {
  const hostname = parse(href)?.hostname;
  if (!hostname) return null;
  const isPartOf = (site: string) => hostname === site || hostname.endsWith(`.${site}`);
  return Object.keys(icons).find((icon) => icons[icon].some(isPartOf)) ?? null;
}

/** Characters of a line, both ends included. */
type Span = readonly [from: number, to: number];

/** The addresses in a line that are over within `span`, and not links yet. */
function addressesIn(line: Node, [from, to]: Span): ReadonlyArray<[Text, Address]> {
  const texts = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  const found: Array<[Text, Address]> = [];
  let before = 0;
  while (texts.nextNode()) {
    const text = texts.currentNode as Text;
    if (!text.parentElement?.closest("a")) {
      for (const address of findAddresses(text.data)) {
        const until = before + address.until;
        if (from <= until && until <= to) found.push([text, address]);
      }
    }
    before += text.length;
  }
  return found;
}

/**
 * Makes links of the addresses that the user has just completed, by Enter or by a
 * space in `typed`. Others stay as they are: the user may have undone their links.
 */
export function linkAddresses(element: HTMLElement, inputType: string, typed: string | null) {
  const selection = getSelection();
  const at = selection?.anchorNode;
  if (!selection?.isCollapsed || !at || !element.contains(at)) return;
  const own = [...element.childNodes].find((child) => child.contains(at));
  if (!own) return;
  const caret = charactersBefore(own, at, selection.anchorOffset);

  let line: Node | null = own;
  let span: Span;
  if (inputType === "insertParagraph") {
    line = own.previousSibling;
    const length = line?.textContent?.length ?? 0;
    span = [length, length];
  } else if (inputType === "insertLineBreak") {
    // Some browsers write the break as a character, others as an element.
    span = [caret - 1, caret];
  } else if (typed && /\s/.test(typed)) {
    span = [caret - typed.length, caret - 1];
  } else return;
  if (!line) return;

  const addresses = addressesIn(line, span);
  if (addresses.length === 0) return;
  try {
    for (let left = addresses.length; left > 0; left--) {
      // Every new link divides the text around it.
      const [next] = addressesIn(line, span);
      if (!next) break;
      const [text, { start, end, href }] = next;
      selection.setBaseAndExtent(text, start, text, end);
      // Unlike a change to the page, the user can undo this.
      if (!document.execCommand("createLink", false, href)) break;
      for (const link of element.querySelectorAll<HTMLAnchorElement>("a:not([target])")) {
        if (link.getAttribute("href") !== href) continue;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        const icon = iconOf(href);
        if (icon) link.setAttribute("data-favicon", icon);
      }
    }
  } finally {
    // Or the next letter would replace the address.
    selection.collapse(...placeAfter(own, caret));
  }
}

/** A click opens a link in a new tab. In text that can be edited, browsers do nothing. */
export function openLink(event: MouseEvent) {
  const link = event.target instanceof Element ? event.target.closest("a") : null;
  if (!link) return;
  event.preventDefault();
  if (link.protocol !== "https:" && link.protocol !== "http:") return;
  window.open(link.href, "_blank", "noopener,noreferrer");
}
