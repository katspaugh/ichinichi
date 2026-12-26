import { describe, expect, it } from "vitest";
import { mergeContent, type Content } from "../src/index";

const note = (...blocks: string[]): Content => ({ blocks, weather: null });
const merge = (base: string[] | null, a: string[], b: string[]) =>
  mergeContent(base && note(...base), note(...a), note(...b));

const sunny = { icon: "sun", temperatureHigh: 20, temperatureLow: 10, unit: "C", city: "Berlin" } as const;
const rainy = { ...sunny, icon: "rain" };

/** Small repeatable generator, so a failure can be replayed from its seed. */
function random(seed: number) {
  let state = seed;
  return (limit: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * limit);
  };
}

function edit(blocks: string[], pick: (limit: number) => number, tag: string): string[] {
  const result = [...blocks];
  for (let step = pick(5); step > 0; step--) {
    const at = pick(result.length + 1);
    const action = pick(3);
    if (action === 0 || at === result.length) result.splice(at, 0, `${tag}${pick(4)}`);
    else if (action === 1) result[at] = `${tag}-edit${pick(4)}`;
    else result.splice(at, 1);
  }
  return result;
}

describe("mergeContent", () => {
  it("combines edits to different paragraphs", () => {
    expect(merge(["a", "b", "c"], ["a2", "b", "c"], ["a", "b", "c2"])).toMatchObject({
      blocks: ["a2", "b", "c2"],
      keptBoth: false,
    });
  });

  it("keeps the order when neighbouring paragraphs were edited", () => {
    expect(merge(["a", "b"], ["z", "b"], ["a", "c"])).toMatchObject({
      blocks: ["z", "c"],
      keptBoth: false,
    });
    expect(merge(["a", "b"], ["z", "b"], ["a", "c", "d"]).blocks).toEqual(["z", "c", "d"]);
  });

  it("keeps an insertion beside an edited paragraph in its place", () => {
    expect(merge(["a", "b"], ["a", "new", "b"], ["a", "b2"]).blocks).toEqual(["a", "new", "b2"]);
    expect(merge(["a", "b"], ["a", "new", "b"], ["a2", "b"]).blocks).toEqual(["a2", "new", "b"]);
  });

  it("keeps the order when overlapping edits have the same length", () => {
    expect(merge(["a", "b"], ["z", "y"], ["a", "c"]).blocks).toEqual(["z", "c", "y"]);
  });

  it("keeps both versions when the same paragraph changed on both devices", () => {
    expect(merge(["a", "b"], ["a", "mine"], ["a", "theirs"])).toMatchObject({
      blocks: ["a", "mine", "theirs"],
      keptBoth: true,
    });
  });

  it("keeps both notes when two devices start the same day offline", () => {
    expect(merge(null, ["phone"], ["laptop"])).toMatchObject({
      blocks: ["laptop", "phone"],
      keptBoth: true,
    });
  });

  it("orders entries added on both devices by time", () => {
    const early = ['<hr data-timestamp="2026-01-01T08:00:00Z">', "zebra"];
    const late = ['<hr data-timestamp="2026-01-01T09:00:00Z">', "apple"];
    expect(merge([], late, early).blocks).toEqual([...early, ...late]);
  });

  it("does not repeat text both sides added", () => {
    expect(merge(["a"], ["a", "same"], ["a", "same"]).blocks).toEqual(["a", "same"]);
  });

  it("applies a deletion the other side did not touch", () => {
    expect(merge(["a", "b"], ["a"], ["a", "b"]).blocks).toEqual(["a"]);
  });

  it("lets an edit win over deleting the paragraph or the whole note", () => {
    expect(merge(["a", "b"], ["a"], ["a", "b2"]).blocks).toEqual(["a", "b2"]);
    expect(merge(["a"], [], ["a2"]).blocks).toEqual(["a2"]);
  });

  it("keeps weather when the other side only changed text", () => {
    const base = { blocks: ["a"], weather: sunny };
    expect(mergeContent(base, { blocks: ["b"], weather: sunny }, base).weather).toEqual(sunny);
    expect(mergeContent(base, base, { blocks: ["a"], weather: rainy }).weather).toEqual(rainy);
  });

  it("never loses new text, gives both devices one result, and respects one-sided edits", () => {
    for (let seed = 1; seed <= 2000; seed++) {
      const pick = random(seed);
      const base = Array.from({ length: pick(6) }, () => `p${pick(4)}`);
      const a = edit(base, pick, "a");
      const b = edit(base, pick, "b");
      const { blocks } = merge(base, a, b);
      const context = JSON.stringify({ seed, base, a, b, blocks });

      for (const block of [...a, ...b]) {
        if (!base.includes(block)) expect(blocks, context).toContain(block);
      }
      for (const block of blocks) expect([...a, ...b], context).toContain(block);
      expect(merge(base, b, a).blocks, context).toEqual(blocks);
      expect(merge(base, a, base).blocks, context).toEqual(a);
      expect(merge(base, a, a).blocks, context).toEqual(a);
    }
  });
});
