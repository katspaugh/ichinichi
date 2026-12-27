import { compareDays, type Day } from "@ichinichi/core";

/** What the search knows of a note. Lives in memory only. */
export interface SearchNote {
  readonly day: Day;
  readonly text: string;
  /** Its section types. */
  readonly types: ReadonlyArray<string>;
}

/** All notes, newest first. */
export type SearchIndex = ReadonlyArray<SearchNote>;

/** Tags that a day has without a section in its note. */
export type ExtraTags = ReadonlyMap<Day, ReadonlyArray<string>>;

export interface SearchQuery {
  /** What the user typed. */
  readonly query: string;
  /** Only days with this tag. */
  readonly tag: string | null;
}

export interface SearchResult {
  readonly day: Day;
  /** The found text and what is around it. `match` is empty if no text was asked for. */
  readonly before: string;
  readonly match: string;
  readonly after: string;
}

/** How many characters are shown before a match: few, so that it is in view on a phone. */
const BEFORE = 20;
/** And after it. */
const AFTER = 50;

/** Tags after which the text goes on elsewhere, so that words do not run together. */
const BREAK = /<(?=\/?(?:blockquote|br|div|h[1-6]|hr|img|li|p)\b)/gi;

const clean = (text: string) => text.replace(/\s+/g, " ").trim().normalize();

/** The text of a note without its HTML. Parsing it here does not run or load anything. */
export function textOf(blocks: ReadonlyArray<string>): string {
  const html = blocks.join("").replace(BREAK, " <");
  return clean(new DOMParser().parseFromString(html, "text/html").body.textContent ?? "");
}

export const indexOf = (notes: ReadonlyArray<SearchNote>): SearchIndex =>
  [...notes].sort((a, b) => compareDays(b.day, a.day));

/** Replaces what is known of one day. Null when it has no note any more. */
export function withNote(index: SearchIndex, day: Day, note: SearchNote | null): SearchIndex {
  const others = index.filter((other) => other.day !== day);
  if (!note) return others;
  const found = others.findIndex((other) => compareDays(other.day, day) < 0);
  const place = found < 0 ? others.length : found;
  return [...others.slice(0, place), note, ...others.slice(place)];
}

/** Matches `query` literally, in any case. */
const patternFor = (query: string) =>
  new RegExp(query.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&"), "iu");

function excerpt(text: string, from: number, length: number): Omit<SearchResult, "day"> {
  const start = Math.max(0, from - BEFORE);
  const end = Math.min(text.length, from + length + AFTER);
  return {
    before: (start > 0 ? "..." : "") + text.slice(start, from),
    match: text.slice(from, from + length),
    after: text.slice(from + length, end) + (end < text.length ? "..." : ""),
  };
}

const noTags: ExtraTags = new Map();

/** Notes that contain the text and have the tag, newest first. */
export function find(
  index: SearchIndex,
  { query, tag }: SearchQuery,
  extra: ExtraTags = noTags,
): SearchResult[] {
  const wanted = clean(query);
  if (!wanted && tag === null) return [];
  const pattern = wanted ? patternFor(wanted) : null;
  return index.flatMap(({ day, text, types }) => {
    if (tag !== null && !types.includes(tag) && !extra.get(day)?.includes(tag)) return [];
    if (!pattern) return [{ day, ...excerpt(text, 0, 0) }];
    const found = pattern.exec(text);
    return found ? [{ day, ...excerpt(text, found.index, found[0].length) }] : [];
  });
}
