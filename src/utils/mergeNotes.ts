import { sanitizeHtml } from "./sanitize";

/** The text under one time rule. Text above the first rule has an empty rule. */
interface Entry {
  rule: string;
  html: string;
}

function childNodesOf(html: string): ChildNode[] {
  return [...new DOMParser().parseFromString(`<body>${html}`, "text/html").body.childNodes];
}

function toHtml(node: Node): string {
  const parent = document.createElement("div");
  parent.append(node.cloneNode(true));
  return parent.innerHTML;
}

/** Entries by their time, which is the same on every device. */
function entriesOf(html: string): Map<string, Entry> {
  const entries = new Map<string, Entry>();
  let current: Entry | undefined;
  for (const node of childNodesOf(sanitizeHtml(html))) {
    const time = node instanceof Element && node.matches("hr") ? node.getAttribute("data-timestamp") : null;
    if (time !== null || !current) {
      current = { rule: time === null ? "" : toHtml(node), html: "" };
      let key = time ?? "";
      while (entries.has(key)) key += "#";
      entries.set(key, current);
    }
    if (time === null) current.html += toHtml(node);
  }
  return entries;
}

/** Lines of an entry. Text outside of a block element gets a div of its own. */
function linesOf(html: string): string[] {
  const lines: string[] = [];
  let line: HTMLElement | null = null;
  const endLine = () => {
    if (line) lines.push(line.outerHTML);
    line = null;
  };
  for (const node of childNodesOf(html)) {
    if (/^(DIV|P|HR|H[1-6]|BLOCKQUOTE)$/.test(node.nodeName)) {
      endLine();
      lines.push(toHtml(node));
    } else if (node.nodeName === "BR" && line) {
      endLine();
    } else if (line || node.nodeType !== Node.TEXT_NODE || node.textContent?.trim()) {
      line ??= document.createElement("div");
      line.append(node.cloneNode(true));
      if (node.nodeName === "BR") endLine();
    }
  }
  endLine();
  return lines;
}

/** `lines` without one occurrence of each item of `removed`. */
function without(lines: string[], removed: string[]): string[] {
  const rest = [...removed];
  return lines.filter((line) => {
    const index = rest.indexOf(line);
    if (index >= 0) rest.splice(index, 1);
    return index < 0;
  });
}

/**
 * Their lines without those deleted here, plus the lines added here. What both
 * sides deleted or added counts once.
 */
function mergeEntry(baseHtml: string, mineHtml: string, theirsHtml: string): string {
  if (mineHtml === baseHtml || mineHtml === theirsHtml) return theirsHtml;
  if (theirsHtml === baseHtml) return mineHtml;

  const [base, mine, theirs] = [baseHtml, mineHtml, theirsHtml].map(linesOf);
  const added = without(without(mine, base), without(theirs, base));
  const result = without(theirs, without(without(base, mine), without(base, theirs)));
  mine.forEach((line, index) => {
    const position = added.indexOf(line);
    if (position < 0) return;
    added.splice(position, 1);
    // After the line it follows here, if that line is still there
    const previous = result.lastIndexOf(mine[index - 1]);
    const start = index === 0 ? 0 : result.length;
    result.splice(previous < 0 ? start : previous + 1, 0, line);
  });
  return result.join("");
}

/**
 * Merges two versions of a day so that no text written on either side is lost.
 * Entries are matched by their time. If both sides changed the same entry, it
 * gets the lines of both. An entry deleted on one side stays if the other wrote
 * in it.
 *
 * `base` is the version both sides started from. Pass null if it is not known:
 * then nothing counts as deleted.
 */
export function mergeNotes(base: string | null, mine: string, theirs: string): string {
  if (mine === base || mine === theirs) return theirs;
  if (theirs === base) return mine;

  const [origins, ours, others] = [base ?? "", mine, theirs].map(entriesOf);
  return [...new Set([...ours.keys(), ...others.keys()])]
    .sort()
    .map((time) => {
      const [origin, our, other] = [origins.get(time), ours.get(time), others.get(time)];
      if (our && other) return other.rule + mergeEntry(origin?.html ?? "", our.html, other.html);
      const left = our ?? other;
      return !left || left.html === origin?.html ? "" : left.rule + left.html;
    })
    .join("");
}
