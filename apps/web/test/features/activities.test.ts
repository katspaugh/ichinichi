// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  ACTIVITY_MODEL,
  candidatesFor,
  entryText,
  isOwnType,
  passagesOf,
  tagsFrom,
} from "../../src/features/autotags/activities";

const words = (count: number) => Array.from({ length: count }, (_, i) => `w${i}`).join(" ");

it("uses the model and the revision of the current app", () => {
  expect(ACTIVITY_MODEL).toEqual({
    name: "MoritzLaurer/deberta-v3-xsmall-zeroshot-v1.1-all-33",
    revision: "262ae02f29173eec1c250f90804dc7edc677dcff",
    hypothesis: "I {}.",
  });
});

describe("candidates", () => {
  it("are the known activities and the user's own section types", () => {
    const known = candidatesFor([]);
    expect(known).toHaveLength(17);
    expect(known).toContainEqual({ type: "run", label: "went for a run" });
    expect(candidatesFor(["morning-pages"]).at(-1)).toEqual({
      type: "morning-pages",
      label: "did morning pages",
    });
    expect([isOwnType("run"), isOwnType("morning-pages")]).toEqual([false, true]);
  });

  it("become tags when the model is sure enough", () => {
    const candidates = candidatesFor([]);
    const result = {
      labels: ["went for a run", "meditated", "sang", "practiced singing", "unknown"],
      scores: [0.85, 0.84, 0.9, 0.95, 1],
    };
    expect(tagsFrom(result, candidates)).toEqual(["run", "singing"]);
  });
});

describe("text for the model", () => {
  it("has a line for each block, without tags, scripts and styles", () => {
    expect(
      entryText(["<div>one <b>two</b></div>", "<div>three<br>four</div>", "<script>x</script>", "<style>y</style>"]),
    ).toBe("one two\nthree\nfour");
    expect(entryText(["<div><br></div>"])).toBe("");
  });

  it("is cut into passages of at most 100 words, between sentences if possible", () => {
    expect(passagesOf("")).toEqual([]);
    expect(passagesOf("One. Two!\nThree")).toEqual(["One. Two! Three"]);
    expect(passagesOf(`${words(60)}. ${words(60)}.`).map((text) => text.split(" ").length)).toEqual([60, 60]);
    expect(passagesOf(words(250)).map((text) => text.split(" ").length)).toEqual([100, 100, 50]);
  });
});
