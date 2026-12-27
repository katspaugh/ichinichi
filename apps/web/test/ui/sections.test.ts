import { sectionTypes } from "@ichinichi/core";
import { expect, it } from "vitest";
import { newSection, sectionHue } from "../../src/ui/sections";

it("begins a section that the journal recognises", () => {
  expect(sectionTypes(newSection("long-run"))).toEqual(["long-run"]);
});

it("gives a section the colour it has in the current app", () => {
  // From src/utils/sectionTypes.ts.
  expect(["run", "dream", "gratitude", "yoga", "long-run"].map(sectionHue)).toEqual([5, 5, 3, 4, 6]);
});
