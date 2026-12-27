// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { machine } from "../../src/features/settings/machine";
import { Version } from "../../src/features/settings/Version";

afterEach(cleanup);

const { initial, transition } = machine;

it("opens one page at a time, and closes it", () => {
  const [closed] = initial;
  expect(closed).toEqual({ page: null });
  const [privacy] = transition(closed, { _tag: "Opened", page: "Privacy" });
  expect(privacy).toEqual({ page: "Privacy" });
  expect(transition(privacy, { _tag: "Opened", page: "About" })[0]).toEqual({ page: "About" });
  expect(transition(privacy, { _tag: "Closed" })[0]).toEqual({ page: null });
});

it("links the version to its commit, but only if the build knows it", () => {
  render(<Version commit="ab12cd3" />);
  expect(screen.getByRole("link").getAttribute("href")).toBe(
    "https://github.com/katspaugh/ichinichi/commit/ab12cd3",
  );
  cleanup();
  render(<Version commit="unknown" />);
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.getByText("unknown")).toBeTruthy();
});
