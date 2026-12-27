import { describe, expect, it } from "vitest";
import { findAddresses, iconOf } from "../../src/features/editor/links";

const found = (text: string, typingAt?: number) =>
  findAddresses(text, typingAt).map(({ start, end, href }) => [text.slice(start, end), href]);

describe("addresses in a text", () => {
  it("are found when they are complete, and get a scheme", () => {
    expect(found("see https://a.example/b?c=1 and www.b.example too")).toEqual([
      ["https://a.example/b?c=1", "https://a.example/b?c=1"],
      ["www.b.example", "https://www.b.example"],
    ]);
  });

  it("are left alone while they are being typed", () => {
    expect(found("https://a.example", 17)).toEqual([]);
    expect(found("https://a.example ", 18)).toHaveLength(1);
    expect(found("https://a.example")).toHaveLength(1);
  });

  it("do not include the punctuation after them", () => {
    expect(found("(https://a.example/x). Yes: https://a.example, https://a.example/w_(x)!")).toEqual([
      ["https://a.example/x", "https://a.example/x"],
      ["https://a.example", "https://a.example"],
      ["https://a.example/w_(x)", "https://a.example/w_(x)"],
    ]);
  });

  it("are not found inside words, or without a host", () => {
    expect(found("xhttps://a.example awww.b.example https:// www. ")).toEqual([]);
  });
});

it("knows sites by their whole name", () => {
  expect(iconOf("https://www.youtube.com/watch?v=1")).toBe("youtube");
  expect(iconOf("https://en.wikipedia.org/wiki/Moon")).toBe("wikipedia");
  expect(iconOf("https://x.com/a")).toBe("x");
  // The current app takes these for x.com and github.com.
  expect(iconOf("https://netflix.com")).toBeNull();
  expect(iconOf("https://notgithub.com")).toBeNull();
  expect(iconOf("not an address")).toBeNull();
});
