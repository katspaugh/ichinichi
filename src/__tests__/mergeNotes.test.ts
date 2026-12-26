// @vitest-environment jsdom
import { mergeNotes } from "../utils/mergeNotes";

// Has its own tests, and takes about 20 ms per call in jsdom
vi.mock("../utils/sanitize", () => ({ sanitizeHtml: (html: string) => html }));

const at = (hour: string) => `<hr data-timestamp="2024-01-01T${hour}:00:00.000Z" contenteditable="false">`;
const line = (text: string) => `<div>${text}</div>`;

describe("mergeNotes", () => {
  it("keeps entries added on both devices, in order of time", () => {
    const base = at("08") + "one";
    const mine = base + at("10") + "mine";
    const theirs = base + at("09") + "theirs";
    expect(mergeNotes(base, mine, theirs)).toBe(base + at("09") + "theirs" + at("10") + "mine");
  });

  it("takes the change of the only side that changed an entry", () => {
    const base = at("08") + "one" + at("09") + "two";
    const mine = at("08") + "one!" + at("09") + "two";
    const theirs = at("08") + "one" + at("09") + "two!";
    expect(mergeNotes(base, mine, theirs)).toBe(at("08") + "one!" + at("09") + "two!");
  });

  it("keeps both versions of a line changed on both devices, once each", () => {
    const base = at("08") + line("title") + line("text");
    const merged = mergeNotes(
      base,
      at("08") + line("title") + line("mine"),
      at("08") + line("title") + line("theirs"),
    );
    expect(merged).toBe(at("08") + line("title") + line("mine") + line("theirs"));
  });

  it("deletes an entry the other device did not touch, but keeps one it wrote in", () => {
    const base = at("08") + "one" + at("09") + "two";
    const mine = at("08") + "one";
    expect(mergeNotes(base, mine + at("10") + "new", base)).toBe(mine + at("10") + "new");
    expect(mergeNotes(base, mine, at("08") + "one" + at("09") + "two!")).toBe(
      at("08") + "one" + at("09") + "two!",
    );
  });

  it("deletes nothing without a common version", () => {
    expect(mergeNotes(null, line("a") + line("b"), line("b") + line("c"))).toBe(
      line("a") + line("b") + line("c"),
    );
  });

  it("does not join plain text of both sides into one line or treat text as markup", () => {
    const merged = mergeNotes("", "mine &lt;b&gt;", "theirs<br>two");
    expect(merged).toBe(line("mine &lt;b&gt;") + line("theirs") + line("two"));
  });

  it("keeps the repeated line that neither side touched", () => {
    const base = line("coffee") + line("coffee");
    const mine = line("coffee") + line("mine");
    const theirs = line("coffee") + line("theirs");
    const merged = mergeNotes(base, mine, theirs);
    expect(merged).toBe(line("coffee") + line("mine") + line("theirs"));
    expect(mergeNotes(theirs, merged, theirs)).toBe(merged);
    expect(mergeNotes(null, merged, theirs)).toBe(merged);
  });

  it("keeps a repeated line that one side added", () => {
    const merged = mergeNotes(line("coffee"), line("coffee") + line("coffee"), line("coffee") + line("tea"));
    expect(merged.match(/coffee/g)).toHaveLength(2);
    expect(merged).toContain("tea");
  });

  it.each([7, 70])("never loses new text and adds nothing when merged again (seed %i)", { timeout: 15_000 }, (seed) => {
    let state = seed;
    const pick = (limit: number) => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return Math.floor((state / 2 ** 32) * limit);
    };
    const hours = ["", "08", "09"];
    const entryLines = (text: string, hour: string) => {
      const parts = text.split(/(?=<hr)/);
      const part = parts.find((p) => (hour ? p.startsWith(at(hour)) : !p.startsWith("<hr"))) ?? "";
      return [...part.matchAll(/<div>(.*?)<\/div>/g)].map((match) => match[1]);
    };
    const change = (note: string[][], tag: string) =>
      note.map((lines) => {
        const next = lines.filter(() => pick(5) > 0);
        for (let i = pick(3); i > 0; i--) next.splice(pick(next.length + 1), 0, `${tag}${pick(3)}`);
        return next;
      });
    const html = (note: string[][]) =>
      note.map((lines, i) => (hours[i] && lines.length ? at(hours[i]) : "") + lines.map(line).join("")).join("");
    const count = (text: string, item: string) => text.split(line(item)).length - 1;
    const sorted = (text: string) => (text.match(/<div>.*?<\/div>|<hr.*?>/g) ?? []).sort();

    for (let round = 0; round < 5; round++) {
      const base = change([[], [], []], "p");
      const [a, b] = [change(base, "a"), change(base, "b")];
      const merged = mergeNotes(html(base), html(a), html(b));
      const context = JSON.stringify({ base, a, b, merged });
      for (const [side, tag] of [[a, "a"], [b, "b"]] as const) {
        for (const item of [0, 1, 2].map((n) => tag + n)) {
          expect(count(merged, item), context).toBe(count(html(side), item));
        }
      }
      expect(mergeNotes(html(b), merged, html(b)), context).toBe(merged);
      expect(mergeNotes(html(a), html(a), merged), context).toBe(merged);

      // A line both sides left alone stays as often as either side has it
      for (const [i, lines] of base.entries()) {
        for (const item of new Set(lines)) {
          const times = (note: string[][]) => note[i].filter((text) => text === item).length;
          const removed = Math.max(times(base) - times(a), times(base) - times(b));
          const kept = entryLines(merged, hours[i]).filter((text) => text === item).length;
          if (a[i].length && b[i].length) expect(kept, context).toBe(times(base) - removed);
        }
      }

      const joined = mergeNotes(null, html(a), html(b));
      expect(sorted(mergeNotes(null, joined, html(b))), context).toEqual(sorted(joined));
      expect(sorted(mergeNotes(null, html(a), joined)), context).toEqual(sorted(joined));
    }
  });
});
