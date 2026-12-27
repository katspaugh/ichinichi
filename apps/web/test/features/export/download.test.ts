// @vitest-environment jsdom
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { runTest } from "@ichinichi/testing";
import { afterEach, expect, it, vi } from "vitest";
import { download } from "../../../src/features/export/download";

afterEach(() => vi.restoreAllMocks());

it("hands the file to the browser, and lets go of it a minute later", () => {
  URL.createObjectURL = vi.fn(() => "blob:it");
  URL.revokeObjectURL = vi.fn();
  const clicked: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    clicked.push(`${this.href} as ${this.download}`);
  });
  return runTest(
    Effect.gen(function* () {
      yield* Fiber.join(yield* Effect.forkChild(download(new Blob(["x"]), "notes.zip")));
      expect(clicked).toEqual(["blob:it as notes.zip"]);
      expect(document.querySelector("a")).toBeNull();
      expect(URL.revokeObjectURL).not.toHaveBeenCalled();
      yield* TestClock.adjust("61 seconds");
      expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:it");
    }).pipe(Effect.provide(TestClock.layer())),
  );
});
