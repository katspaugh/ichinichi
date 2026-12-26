import { describe, expect, it } from "vitest";
import { entriesOf, ruleFor, withEntry, withoutBlankEntries } from "../../src/features/editor/entries";

const rule = (time: string, label = "8:06 AM") =>
  `<hr data-timestamp="${time}" data-label="${label}" contenteditable="false">`;
const [early, late] = [rule("2026-12-26T07:06:00.000Z"), rule("2026-12-26T09:00:00.000Z")];

describe("entries of a day", () => {
  it("splits a note at the rules that carry a time", () => {
    expect(entriesOf(["<div>old</div>", early, "<div>a</div>", "<hr>", "<div>b</div>", late])).toEqual([
      { id: "#0", rule: null, label: "", blocks: ["<div>old</div>"] },
      { id: `${early}#0`, rule: early, label: "8:06 AM", blocks: ["<div>a</div>", "<hr>", "<div>b</div>"] },
      { id: `${late}#0`, rule: late, label: "8:06 AM", blocks: [] },
    ]);
  });

  it("tells entries with the same rule apart", () => {
    const blocks = [early, "<div>a</div>", early, "<div>b</div>"];
    const [first, second] = entriesOf(blocks);
    expect(first.id).not.toBe(second.id);
    expect(withEntry(blocks, second.id, ["<div>c</div>"])).toEqual([
      early,
      "<div>a</div>",
      early,
      "<div>c</div>",
    ]);
  });

  it("reads rules as the old app wrote them, in any attribute order", () => {
    const old = `<hr contenteditable="false" data-label="8:06 &amp; more" data-timestamp="x">`;
    expect(entriesOf([old])[0]).toMatchObject({ rule: old, label: "8:06 & more" });
  });

  it("has no entries in an empty note", () => {
    expect(entriesOf([])).toEqual([]);
  });

  it("writes a rule with the time of day as its label", () => {
    const written = ruleFor(new Date(2026, 11, 26, 8, 6), "en-US");
    expect(entriesOf([written])[0].label).toMatch(/^8:06\sAM$/);
    expect(written).toContain(`data-timestamp="${new Date(2026, 11, 26, 8, 6).toISOString()}"`);
  });
});

describe("changing one entry", () => {
  it("replaces its text and leaves the rest alone", () => {
    const blocks = ["<div>old</div>", early, "<div>a</div>", late, "<div>b</div>"];
    expect(withEntry(blocks, `${early}#0`, ["<div>x</div>", "<div>y</div>"])).toEqual([
      "<div>old</div>",
      early,
      "<div>x</div>",
      "<div>y</div>",
      late,
      "<div>b</div>",
    ]);
  });

  it("puts back an entry that is gone, at the end", () => {
    expect(withEntry(["<div>old</div>"], `${early}#0`, ["<div>a</div>"])).toEqual([
      "<div>old</div>",
      early,
      "<div>a</div>",
    ]);
  });

  it("drops entries without text, but not one that is being written", () => {
    const blocks = [early, "<div><br></div>", late, "<div>b</div>"];
    expect(withoutBlankEntries(blocks)).toEqual([late, "<div>b</div>"]);
    expect(withoutBlankEntries(blocks, `${early}#0`)).toEqual(blocks);
  });
});
