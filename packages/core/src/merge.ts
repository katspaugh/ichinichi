import { match, mergeBlocks } from "./mergeBlocks";
import type { Weather } from "./note";

export interface Content {
  readonly blocks: ReadonlyArray<string>;
  readonly weather: Weather | null;
}

export interface MergeResult extends Content {
  /** Both sides changed the same place, so both versions were kept. */
  readonly keptBoth: boolean;
}

/** The text under one time rule. Text above the first rule has no rule. */
interface Entry {
  readonly rule: string | null;
  readonly time: string;
  readonly blocks: string[];
}
type Entries = ReadonlyMap<string, Entry>;

const TimeRule = /^<hr\b[^>]*\bdata-timestamp="([^"]*)"/i;

/** Entries by a key that is the same on every device: their time, numbered if it repeats. */
function entriesOf(blocks: readonly string[]): Entries {
  const entries = new Map<string, Entry>();
  let current: Entry | undefined;
  for (const block of blocks) {
    const time = TimeRule.exec(block)?.[1];
    if (time !== undefined || !current) {
      current = { rule: time === undefined ? null : block, time: time ?? "", blocks: [] };
      let count = 0;
      while (entries.has(`${current.time}#${count}`)) count++;
      entries.set(`${current.time}#${count}`, current);
    }
    if (time === undefined) current.blocks.push(block);
  }
  return entries;
}

/** Keeps the order of each side, and puts entries that only one side has in order of time. */
function mergeOrder(a: Entries, b: Entries): Set<string> {
  const [left, right] = [[...a.keys()], [...b.keys()]];
  const order = new Set<string>();
  let [i, j] = [0, 0];
  const takeUntil = (endLeft: number, endRight: number) => {
    while (i < endLeft || j < endRight) {
      const isLeftNext = j >= endRight || (i < endLeft && left[i] <= right[j]);
      order.add(isLeftNext ? left[i++] : right[j++]);
    }
  };
  match(left, right).forEach((inRight, inLeft) => {
    if (inRight >= 0) takeUntil(inLeft, inRight);
  });
  takeUntil(left.length, right.length);
  return order;
}

/** Only one side still has this entry. */
function mergeRemoved(origin: Entry | undefined, left: Entry): string[] {
  // Writing beats deleting. The whole entry stays, so the new text keeps its place.
  const hasNewText = !origin || left.blocks.some((block) => !origin.blocks.includes(block));
  return hasNewText ? toBlocks(left.rule, left.blocks) : [];
}

const toBlocks = (rule: string | null, blocks: string[]) =>
  rule === null ? blocks : [rule, ...blocks];

const choose = <T>(base: T, a: T, b: T) => (a === base ? b : a);

/**
 * Three-way merge. Entries are matched by their time first, so text never moves to
 * another entry; then the blocks of each entry are merged. A block that is not in
 * `base` but is on either side is always in the result, so no writing is lost.
 */
export function mergeContent(base: Content | null, one: Content, other: Content): MergeResult {
  const text = (content: Content | null) => JSON.stringify(content?.blocks ?? []);
  // A fixed order of the sides gives every device the same result.
  const [a, b] = text(one) <= text(other) ? [one, other] : [other, one];
  const weather = mergeWeather(base?.weather ?? null, a.weather, b.weather);
  if (text(a) === text(b) || text(b) === text(base)) {
    return { blocks: a.blocks, weather, keptBoth: false };
  }
  if (text(a) === text(base)) return { blocks: b.blocks, weather, keptBoth: false };

  const [origins, lefts, rights] = [base?.blocks ?? [], a.blocks, b.blocks].map(entriesOf);
  let keptBoth = false;
  const blocks = [...mergeOrder(lefts, rights)].flatMap((key) => {
    const [origin, left, right] = [origins.get(key), lefts.get(key), rights.get(key)];
    if (!left || !right) return mergeRemoved(origin, (left ?? right) as Entry);
    const merged = mergeBlocks(origin?.blocks ?? [], left.blocks, right.blocks);
    keptBoth ||= merged.keptBoth;
    return toBlocks(choose(origin?.rule ?? null, left.rule, right.rule), merged.blocks);
  });
  return { blocks, weather, keptBoth };
}

function mergeWeather(base: Weather | null, a: Weather | null, b: Weather | null): Weather | null {
  const text = (weather: Weather | null) =>
    weather === null
      ? ""
      : JSON.stringify([
          weather.icon,
          weather.temperatureHigh,
          weather.temperatureLow,
          weather.unit,
          weather.city,
        ]);
  if (text(a) === text(base)) return b;
  if (text(b) === text(base)) return a;
  return text(a) >= text(b) ? a : b;
}
