// @vitest-environment jsdom
import { parseDay, type Day } from "@ichinichi/core";
import { describe, expect, it } from "vitest";
import { find, indexOf, textOf, withNote, type SearchNote } from "../../src/features/search/find";

const day = (text: string) => parseDay(text) as Day;
const note = (on: string, text: string, types: string[] = []): SearchNote => ({
  day: day(on),
  text,
  types,
});
const days = (index: ReturnType<typeof indexOf>, query: string, tag: string | null = null) =>
  find(index, { query, tag }).map((result) => result.day);

describe("the text of a note", () => {
  it("has no tags, and spaces between paragraphs, lines and entries", () => {
    expect(
      textOf([
        '<hr data-timestamp="2026-12-26T10:00:00Z" data-label="10:00">',
        "<div><b>Bold</b> text with <a href='#'>link</a></div>",
        "<div>second<br>line</div>",
      ]),
    ).toBe("Bold text with link second line");
  });

  it("keeps a word whole when only a part of it is formatted", () => {
    expect(textOf(["<div>un<b>believ</b>able</div>"])).toBe("unbelievable");
  });

  it("shows characters, not their HTML names", () => {
    expect(textOf(["<div>a &lt;b&gt; &amp;&nbsp;c</div>"])).toBe("a <b> & c");
  });

  it("is the same for letters typed in one or two parts", () => {
    expect(textOf(["<div>cafe\u0301</div>"])).toBe("caf\u00e9");
  });
});

describe("finding notes", () => {
  const index = indexOf([
    note("28-02-2026", "Compiled meeting notes from standup"),
    note("01-01-2026", "Unrelated content"),
    note("14-03-2026", "Team Meeting notes for Q1"),
  ]);

  it("ignores case and lists the newest first", () => {
    expect(days(index, "MEETING")).toEqual(["14-03-2026", "28-02-2026"]);
  });

  it("finds nothing for blank text without a tag, and for text that is nowhere", () => {
    expect(days(index, "  ")).toEqual([]);
    expect(days(index, "xyz")).toEqual([]);
  });

  it("ignores spaces around the text and extra ones inside", () => {
    expect(days(index, "  meeting   notes ")).toEqual(["14-03-2026", "28-02-2026"]);
  });

  it("takes every character literally", () => {
    const odd = indexOf([note("01-01-2026", "a+b (c) [d] \\ $1.50? 50/50 x-y ^|{}")]);
    for (const query of ["a+b", "(c)", "[d]", "\\", "$1.50?", "50/50", "x-y", "^|{}"]) {
      expect(days(odd, query), query).toHaveLength(1);
    }
    expect(days(odd, ".*")).toEqual([]);
  });

  it("finds a decomposed letter that was typed whole", () => {
    expect(days(indexOf([note("01-01-2026", "caf\u00e9")]), "cafe\u0301")).toHaveLength(1);
  });

  it("marks the match, with the text around it", () => {
    const [result] = find(indexOf([note("01-01-2026", "Hello World")]), {
      query: "world",
      tag: null,
    });
    expect(result).toEqual({
      day: "01-01-2026",
      before: "Hello ",
      match: "World",
      after: "",
    });
  });

  it("cuts long text on both sides of the match", () => {
    const text = "A".repeat(60) + "MATCH" + "B".repeat(60);
    const [result] = find(indexOf([note("01-01-2026", text)]), { query: "match", tag: null });
    expect(result).toMatchObject({
      before: "..." + "A".repeat(20),
      match: "MATCH",
      after: "B".repeat(50) + "...",
    });
  });

  it("marks the right letters after ones that change length in lower case", () => {
    const [result] = find(indexOf([note("01-01-2026", "\u0130\u0130 word")]), {
      query: "WORD",
      tag: null,
    });
    expect(result.match).toBe("word");
  });
});

describe("a tag", () => {
  const index = indexOf([
    note("19-10-2026", "Played at rehearsal.", ["trumpet"]),
    note("20-10-2026", "Worked on my embouchure and scales.", ["trumpet"]),
    note("18-10-2026", "Read a book about trumpet music.", ["reading"]),
  ]);

  it("lists all its notes without a text, showing how each begins", () => {
    const results = find(index, { query: "", tag: "trumpet" });
    expect(results.map((result) => result.day)).toEqual(["20-10-2026", "19-10-2026"]);
    expect(results[0]).toMatchObject({ before: "", match: "", after: "Worked on my embouchure and scales." });
  });

  it("limits a text search to its notes", () => {
    expect(days(index, "scales", "trumpet")).toEqual(["20-10-2026"]);
    expect(days(index, "book", "trumpet")).toEqual([]);
  });

  it("also finds days that were tagged without a section", () => {
    const tags = new Map([[day("18-10-2026"), ["trumpet"]]]);
    expect(find(index, { query: "", tag: "trumpet" }, tags)).toHaveLength(3);
  });
});

describe("changing one note", () => {
  const index = indexOf([note("01-01-2026", "one"), note("03-01-2026", "three")]);

  it("adds it in its place, replaces it, and removes it", () => {
    const added = withNote(index, day("02-01-2026"), note("02-01-2026", "two"));
    expect(added.map(({ text }) => text)).toEqual(["three", "two", "one"]);
    const replaced = withNote(added, day("02-01-2026"), note("02-01-2026", "zwei"));
    expect(replaced.map(({ text }) => text)).toEqual(["three", "zwei", "one"]);
    expect(withNote(replaced, day("02-01-2026"), null)).toEqual(index);
  });
});
