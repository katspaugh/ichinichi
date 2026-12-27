import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { decodeNote, encodeNote, isBlank, onlyRemoves, parseDay, sectionTypes, type Day, type Note } from "../src/index";

const note: Note = {
  day: parseDay("26-12-2026") as Day,
  version: { phone: 3 },
  blocks: ["<p>日記 📝</p>"],
  weather: { icon: "sun", temperatureHigh: 4, temperatureLow: -2, unit: "C", city: "Berlin" },
  updatedAt: "2026-12-26T10:00:00.000Z",
};
const failure = (text: string) => Effect.runSync(Effect.flip(decodeNote(text)))._tag;
const stored = (change: object) => JSON.stringify({ v: 1, note: { ...note, ...change } });

describe("note format", () => {
  it("survives a round trip", () => {
    expect(Effect.runSync(decodeNote(encodeNote(note)))).toEqual(note);
  });

  it("has a fixed stored form, so old notes stay readable", () => {
    expect(JSON.parse(encodeNote(note))).toEqual({ v: 1, note });
  });

  it("tells a newer format apart from damage", () => {
    expect(failure('{"v":2}')).toBe("NewerFormat");
  });

  it.each([
    ["not JSON", "{"],
    ["an array", "[]"],
    ["no format number", JSON.stringify({ note })],
    ["a bad day", stored({ day: "2026-12-26" })],
    ["a bad version", stored({ version: { phone: 0 } })],
    ["bad blocks", stored({ blocks: [1] })],
    ["bad weather", stored({ weather: { icon: "sun" } })],
    ["missing weather", stored({ weather: undefined })],
  ])("rejects %s", (_name, text) => {
    expect(failure(text)).toBe("MalformedNote");
  });
});

describe("isBlank", () => {
  it.each([[[]], [["<p><br></p>", " "]], [["<p>&nbsp;</p>"]]])("%j is blank", (blocks) =>
    expect(isBlank(blocks)).toBe(true),
  );
  it.each([[["<p>x</p>"]], [['<img data-image-id="1">']]])("%j is not blank", (blocks) =>
    expect(isBlank(blocks)).toBe(false),
  );
});

describe("onlyRemoves", () => {
  it.each([
    ["a letter", ["<p>ab</p>"], ["<p>a</p>"]],
    ["the end of a line", ["<p>a</p>", "<p>b</p>"], ["<p>ab</p>"]],
    ["a word before a space", ["<p>a b</p>"], ["<p>a&nbsp;</p>"]],
    ["an image", ['<p>a<img data-image-id="i"></p>'], ["<p>a</p>"]],
    ["everything", ["<p>a</p>"], []],
    ["nothing", ["<p>a</p>"], ["<p><b>a</b></p>"]],
  ])("is true for %s", (_name, before, after) => expect(onlyRemoves(before, after)).toBe(true));

  it.each([
    ["a new letter", ["<p>ab</p>"], ["<p>ac</p>"]],
    ["another order", ["<p>ab</p>"], ["<p>ba</p>"]],
    ["a new image", ["<p>ab</p>"], ['<p>a<img data-image-id="i"></p>']],
  ])("is false for %s", (_name, before, after) => expect(onlyRemoves(before, after)).toBe(false));
});

it("lists each section type once", () => {
  expect(
    sectionTypes(['<h2 data-section-type="run">', "<p>", '<h2 data-section-type="dream">', '<h2 data-section-type="run">']),
  ).toEqual(["run", "dream"]);
});
