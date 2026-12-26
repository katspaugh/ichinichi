import { expect, it } from "vitest";
import { includes, nextVersion } from "../src/index";

it("recognises successors, ancestors and separate branches", () => {
  const start = nextVersion("phone");
  const phone = nextVersion("phone", start);
  const laptop = nextVersion("laptop", start);
  expect(includes(phone, start)).toBe(true);
  expect(includes(start, phone)).toBe(false);
  expect(includes(phone, laptop) || includes(laptop, phone)).toBe(false);
  const merged = nextVersion("phone", phone, laptop);
  expect(includes(merged, phone) && includes(merged, laptop)).toBe(true);
  expect(merged).toEqual({ phone: 3, laptop: 1 });
});

it("treats an inherited property name as an ordinary writer", () => {
  expect(includes({}, { toString: 1 })).toBe(false);
  expect(nextVersion("constructor")).toEqual({ constructor: 1 });
});
