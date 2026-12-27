import { charactersBefore, placeAfter } from "./caret";

interface Address {
  readonly start: number;
  readonly end: number;
  readonly href: string;
}

/** `URL.canParse` is missing in Safari 16. */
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

/** Addresses in a text, except the one that the caret at `typingAt` is in or behind. */
export function findAddresses(text: string, typingAt?: number): Address[] {
  return [...text.matchAll(Candidate)].flatMap(({ index: start, 0: found }) => {
    const isTyping = typingAt !== undefined && start < typingAt && typingAt <= start + found.length;
    const address = trimmed(found);
    const href = /^www\./i.test(address) ? `https://${address}` : address;
    if (isTyping || /^www\.?$/i.test(address) || !parse(href)) return [];
    return [{ start, end: start + address.length, href }];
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

/** The addresses in a line that are not links yet. `caret` counts characters of the line. */
function addressesIn(line: Node, caret: number | undefined): ReadonlyArray<[Text, Address]> {
  const texts = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  const found: Array<[Text, Address]> = [];
  let before = 0;
  while (texts.nextNode()) {
    const text = texts.currentNode as Text;
    if (!text.parentElement?.closest("a")) {
      const typingAt = caret === undefined ? undefined : caret - before;
      for (const address of findAddresses(text.data, typingAt)) found.push([text, address]);
    }
    before += text.length;
  }
  return found;
}

/**
 * Makes links of the addresses that the user has completed: in the line with the caret,
 * and in the one before it, where the caret was until Enter.
 */
export function linkAddresses(element: HTMLElement) {
  const selection = getSelection();
  const at = selection?.anchorNode;
  if (!selection?.isCollapsed || !at || !element.contains(at)) return;
  const own = [...element.childNodes].find((line) => line.contains(at));
  if (!own) return;
  const caret = charactersBefore(own, at, selection.anchorOffset);
  let hasLinked = false;
  for (const line of [own, own.previousSibling]) {
    if (!line) continue;
    const typingAt = line === own ? caret : undefined;
    const addresses = addressesIn(line, typingAt);
    for (let left = addresses.length; left > 0; left--) {
      // Every new link divides the text around it.
      const [next] = addressesIn(line, typingAt);
      if (!next) break;
      const [text, { start, end, href }] = next;
      selection.setBaseAndExtent(text, start, text, end);
      // Unlike a change to the page, the user can undo this.
      hasLinked = document.execCommand("createLink", false, href) || hasLinked;
    }
    if (!hasLinked || !(line instanceof Element)) continue;
    for (const link of line.querySelectorAll<HTMLAnchorElement>("a:not([target])")) {
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      const icon = iconOf(link.href);
      if (icon) link.setAttribute("data-favicon", icon);
    }
  }
  if (hasLinked) selection.collapse(...placeAfter(own, caret));
}

/** A click opens a link in a new tab. In text that can be edited, browsers do nothing. */
export function openLink(event: MouseEvent) {
  const link = event.target instanceof Element ? event.target.closest("a") : null;
  if (!link?.href) return;
  event.preventDefault();
  window.open(link.href, "_blank", "noopener,noreferrer");
}
