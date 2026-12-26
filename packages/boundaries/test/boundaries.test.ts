import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, onTestFinished } from "vitest";
import { findViolations, findWorkspaces, type Graph } from "../src/index";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const graph: Graph = JSON.parse(
  readFileSync(join(root, "packages/boundaries/boundaries.json"), "utf8"),
);

function project(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "boundaries-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

const manifest = (name: string, dependencies: string[] = []) =>
  JSON.stringify({
    name,
    dependencies: Object.fromEntries(dependencies.map((d) => [d, "workspace:*"])),
  });

const small: Graph = {
  "@ichinichi/a": ["@ichinichi/b"],
  "@ichinichi/b": [],
};

describe("this repository", () => {
  it("has no broken module boundaries", () => {
    expect(findWorkspaces(root).length).toBeGreaterThan(4);
    expect(findViolations(root, graph)).toEqual([]);
  });

  it("keeps plaintext modules out of sync and store", () => {
    for (const name of ["@ichinichi/sync", "@ichinichi/store", "@ichinichi/remote-supabase"]) {
      expect(graph[name]).not.toContain("@ichinichi/crypto");
      expect(graph[name]).not.toContain("@ichinichi/core");
      expect(graph[name]).not.toContain("@ichinichi/journal");
    }
  });
});

describe("findViolations", () => {
  const check = (source: string, dependencies = ["@ichinichi/b"], path = "src/x.ts") =>
    findViolations(
      project({
        "packages/a/package.json": manifest("@ichinichi/a", dependencies),
        [`packages/a/${path}`]: source,
      }),
      small,
    );

  it("accepts a declared, allowed import", () => {
    expect(check('import { b } from "@ichinichi/b";')).toEqual([]);
  });

  it.each([
    ["a forbidden package", 'import "@ichinichi/c";', "may not import"],
    ["a type-only forbidden import", 'import type { C } from "@ichinichi/c";', "may not import"],
    ["a re-export", 'export * from "@ichinichi/c";', "may not import"],
    ["a dynamic import", 'void import("@ichinichi/c");', "may not import"],
    ["a deep import", 'import "@ichinichi/b/src/secret";', "reaches inside"],
    ["a path out of the package", 'import "../../b/src/index";', "leaves the package"],
    ["test helpers in shipped code", 'import "@ichinichi/testing";', "tests only"],
  ])("rejects %s", (_name, source, message) => {
    expect(check(source)).toEqual([expect.stringContaining(message)]);
  });

  it("rejects an allowed import missing from package.json", () => {
    expect(check('import "@ichinichi/b";', [])).toEqual([
      expect.stringContaining("not in package.json"),
    ]);
  });

  it("rejects a forbidden dependency in package.json", () => {
    expect(check("export {};", ["@ichinichi/c"])).toEqual([
      expect.stringContaining("may not depend on"),
    ]);
  });

  it("allows test helpers in tests", () => {
    expect(check('import "@ichinichi/testing";', [], "test/x.test.ts")).toEqual([]);
  });

  it.each([
    ["src/app.ts", "./features/editor", true],
    ["src/app.ts", "./features/editor/machine", false],
    ["src/features/calendar/view.ts", "../editor", true],
    ["src/features/calendar/view.ts", "../editor/machine", false],
    ["src/features/editor/view.ts", "./machine", true],
    ["src/features/editor/parts/toolbar.ts", "../machine", true],
  ])("%s importing %s: allowed %s", (path, specifier, allowed) => {
    const expected = allowed ? [] : [expect.stringContaining("reaches inside feature editor")];
    expect(check(`import "${specifier}";`, [], path)).toEqual(expected);
  });

  it("rejects a package that is not listed", () => {
    expect(
      findViolations(project({ "packages/z/package.json": manifest("@ichinichi/z") }), small),
    ).toEqual([expect.stringContaining("missing from boundaries.json")]);
  });
});
