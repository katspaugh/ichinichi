import type { Weather } from "./note";

export interface Content {
  readonly blocks: ReadonlyArray<string>;
  readonly weather: Weather | null;
}

export interface MergeResult extends Content {
  /** Both sides changed the same place, so both versions were kept. */
  readonly keptBoth: boolean;
}

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((item, index) => item === b[index]);

/** For each index of `base`, the index in `side` it survives at, or -1. */
function match(base: readonly string[], side: readonly string[]): number[] {
  const width = side.length + 1;
  const lengths = new Uint32Array((base.length + 1) * width);
  for (let i = base.length - 1; i >= 0; i--) {
    for (let j = side.length - 1; j >= 0; j--) {
      lengths[i * width + j] =
        base[i] === side[j]
          ? lengths[(i + 1) * width + j + 1] + 1
          : Math.max(lengths[(i + 1) * width + j], lengths[i * width + j + 1]);
    }
  }
  const result = new Array<number>(base.length).fill(-1);
  for (let i = 0, j = 0; i < base.length && j < side.length; ) {
    if (base[i] === side[j]) result[i++] = j++;
    else if (lengths[(i + 1) * width + j] >= lengths[i * width + j + 1]) i++;
    else j++;
  }
  return result;
}

/** Order that does not depend on which device merges: by entry time, then text. */
function inStableOrder(a: string[], b: string[]): [string[], string[]] {
  const key = (blocks: string[]) => {
    const time = /data-timestamp="([^"]*)"/.exec(blocks.join(""))?.[1] ?? "";
    return `${time}\n${blocks.join("\n")}`;
  };
  return key(a) <= key(b) ? [a, b] : [b, a];
}

/** `base[from..to)` was replaced by `blocks` on one side. */
interface Edit {
  from: number;
  to: number;
  blocks: string[];
}

function editsOf(base: readonly string[], side: readonly string[]): Edit[] {
  const survivors = match(base, side);
  const edits: Edit[] = [];
  let [from, start] = [0, 0];
  for (let i = 0; i <= base.length; i++) {
    const end = i === base.length ? side.length : survivors[i];
    if (end < 0) continue;
    if (i > from || end > start) edits.push({ from, to: i, blocks: side.slice(start, end) });
    [from, start] = [i + 1, end + 1];
  }
  return edits;
}

/** Edits next to each other are independent; two insertions at one point are not. */
const collide = (a: Edit, b: Edit) =>
  (a.from < b.to && b.from < a.to) || (a.from === b.from && a.to === b.to);

function applyEdits(base: readonly string[], edits: Edit[], from: number, to: number): string[] {
  const result: string[] = [];
  let at = from;
  for (const edit of edits) {
    result.push(...base.slice(at, edit.from), ...edit.blocks);
    at = edit.to;
  }
  return [...result, ...base.slice(at, to)];
}

/** Both sides changed `base` here. Keeps everything either side wrote. */
function mergeCollision(base: string[], a: string[], b: string[]) {
  if (sameList(a, b)) return { blocks: a, keptBoth: false };

  if (a.length === base.length && b.length === base.length) {
    // Same number of paragraphs: compare them one by one, so order is preserved.
    let keptBoth = false;
    const blocks = base.flatMap((original, i) => {
      if (a[i] === b[i] || b[i] === original) return [a[i]];
      if (a[i] === original) return [b[i]];
      keptBoth = true;
      return inStableOrder([a[i]], [b[i]]).flat();
    });
    return { blocks, keptBoth };
  }

  const [first, second] = inStableOrder(a, b);
  // A base block survives only if neither side removed it; new blocks always do.
  const kept = first.filter((block) => !base.includes(block) || second.includes(block));
  const added = second.filter((block) => !base.includes(block) && !first.includes(block));
  const keptBoth = [a, b].every((side) => side.some((block) => !base.includes(block)));
  return { blocks: [...kept, ...added], keptBoth };
}

/**
 * Three-way merge. A block that is not in `base` but is on either side is always
 * in the result, so no writing is lost; an edit therefore beats a deletion.
 */
export function mergeContent(base: Content | null, a: Content, b: Content): MergeResult {
  const origin = base?.blocks ?? [];
  const left = editsOf(origin, a.blocks);
  const right = editsOf(origin, b.blocks);
  const blocks: string[] = [];
  let keptBoth = false;
  let at = 0;

  while (left.length || right.length) {
    // Start with the earlier edit; at the same place, an insertion goes first.
    const isLeftFirst =
      !right.length ||
      (left.length > 0 &&
        (left[0].from - right[0].from || left[0].to - right[0].to) <= 0);
    const [mine, theirs] = isLeftFirst ? [left, right] : [right, left];
    const first = mine.shift() as Edit;
    const groups = { mine: [first], theirs: [] as Edit[] };
    // Pull in every edit that touches the group, from both sides, until none does.
    for (let grew = true; grew; ) {
      grew = false;
      for (const [queue, group, others] of [
        [theirs, groups.theirs, groups.mine],
        [mine, groups.mine, groups.theirs],
      ]) {
        while (queue.length && others.some((edit) => collide(edit, queue[0]))) {
          group.push(queue.shift() as Edit);
          grew = true;
        }
      }
    }

    const all = [...groups.mine, ...groups.theirs];
    const from = Math.min(...all.map((edit) => edit.from));
    const to = Math.max(...all.map((edit) => edit.to));
    blocks.push(...origin.slice(at, from));
    const ours = applyEdits(origin, groups.mine, from, to);
    if (groups.theirs.length === 0) {
      blocks.push(...ours);
    } else {
      const other = applyEdits(origin, groups.theirs, from, to);
      const merged = mergeCollision(origin.slice(from, to), ours, other);
      blocks.push(...merged.blocks);
      keptBoth ||= merged.keptBoth;
    }
    at = to;
  }
  blocks.push(...origin.slice(at));

  return { blocks, weather: mergeWeather(base?.weather ?? null, a.weather, b.weather), keptBoth };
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
