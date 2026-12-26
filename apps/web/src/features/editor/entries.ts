import { isBlank } from "@ichinichi/core";

/** Top-level HTML nodes of a note, or of a part of it. */
export type Blocks = ReadonlyArray<string>;

export interface Entry {
  /** The rule and its position among equal rules, so that it is unique. */
  readonly id: string;
  /** Null for text above the first rule, as notes had before entries. */
  readonly rule: string | null;
  /** Time of day, as written when the entry began. */
  readonly label: string;
  readonly blocks: Blocks;
}

interface Placed extends Entry {
  /** Where the entry starts and ends in the note, rule included. */
  readonly from: number;
  readonly to: number;
}

const Rule = /^<hr\b[^>]*\bdata-timestamp="[^"]*"[^>]*>$/i;

const labelOf = (rule: string) =>
  (/\bdata-label="([^"]*)"/i.exec(rule)?.[1] ?? "")
    .replace(/&nbsp;/g, "\u00a0")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");

function place(note: Blocks): Placed[] {
  const starts = note.flatMap((block, index) => (Rule.test(block) ? [index] : []));
  if (note.length > 0 && starts[0] !== 0) starts.unshift(0);
  const seen = new Map<string, number>();
  return starts.map((from, i) => {
    const to = starts[i + 1] ?? note.length;
    const rule = Rule.test(note[from]) ? note[from] : null;
    const count = seen.get(rule ?? "") ?? 0;
    seen.set(rule ?? "", count + 1);
    return {
      id: idOf(rule, count),
      rule,
      label: rule ? labelOf(rule) : "",
      blocks: note.slice(rule ? from + 1 : from, to),
      from,
      to,
    };
  });
}

const idOf = (rule: string | null, count: number) => `${rule ?? ""}#${count}`;

/** The id a new entry with this rule gets when it is added to the end. */
export const newId = (note: Blocks, rule: string) =>
  idOf(rule, note.filter((block) => block === rule).length);

/** The entries of a note, oldest first. */
export const entriesOf = (note: Blocks): Entry[] =>
  place(note).map(({ id, rule, label, blocks }) => ({ id, rule, label, blocks }));

export const blocksOf = (note: Blocks, id: string): Blocks =>
  place(note).find((entry) => entry.id === id)?.blocks ?? [];

/** Replaces the text of an entry. One that is gone comes back at the end. */
export function withEntry(note: Blocks, id: string, blocks: Blocks): Blocks {
  const entry = place(note).find((one) => one.id === id);
  const rule = entry ? entry.rule : id.slice(0, id.lastIndexOf("#")) || null;
  const text = rule === null ? blocks : [rule, ...blocks];
  const { from, to } = entry ?? { from: note.length, to: note.length };
  return [...note.slice(0, from), ...text, ...note.slice(to)];
}

export function withoutEntry(note: Blocks, id: string): Blocks {
  const entry = place(note).find((one) => one.id === id);
  return entry ? [...note.slice(0, entry.from), ...note.slice(entry.to)] : note;
}

/** `except` is an entry that may stay blank, because it is being written. */
export const withoutBlankEntries = (note: Blocks, except?: string | null): Blocks =>
  place(note)
    .filter((entry) => entry.id === except || !isBlank(entry.blocks))
    .flatMap((entry) => note.slice(entry.from, entry.to));

/** The rule that starts an entry written at this moment. */
export function ruleFor(now: Date, locale = "en-US"): string {
  const label = now.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  return `<hr data-timestamp="${now.toISOString()}" data-label="${label}" contenteditable="false">`;
}
