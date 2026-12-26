import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript";

const TEST_ONLY = "@ichinichi/testing";
const INTERNAL = /^@ichinichi\//;

export type Graph = Record<string, string[]>;

interface Workspace {
  name: string;
  dir: string;
  dependencies: string[];
}

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules" || entry.name === "dist") return [];
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return filesUnder(path);
    return /\.[cm]?tsx?$/.test(entry.name) ? [path] : [];
  });
}

export function findWorkspaces(root: string): Workspace[] {
  return ["packages", "apps"].flatMap((group) => {
    const parent = join(root, group);
    if (!existsSync(parent)) return [];
    return readdirSync(parent)
      .map((name) => join(parent, name))
      .filter((dir) => existsSync(join(dir, "package.json")))
      .map((dir) => {
        const json = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
        return {
          name: json.name,
          dir,
          dependencies: Object.keys({
            ...json.dependencies,
            ...json.peerDependencies,
            ...json.optionalDependencies,
          }),
        };
      });
  });
}

/** Every broken module boundary under `root`, as readable messages. */
export function findViolations(root: string, graph: Graph): string[] {
  const problems: string[] = [];
  for (const workspace of findWorkspaces(root)) {
    const allowed = graph[workspace.name];
    if (!allowed) {
      problems.push(`${workspace.name}: missing from boundaries.json`);
      continue;
    }
    for (const dependency of workspace.dependencies) {
      if (INTERNAL.test(dependency) && !allowed.includes(dependency)) {
        problems.push(`${workspace.name}: package.json may not depend on ${dependency}`);
      }
    }
    for (const file of filesUnder(workspace.dir)) {
      const isTest = relative(workspace.dir, file).startsWith("test");
      const { importedFiles } = ts.preProcessFile(readFileSync(file, "utf8"), true, true);
      for (const { fileName: specifier } of importedFiles) {
        const problem = checkImport(specifier, file, workspace, allowed, isTest);
        if (problem) problems.push(`${relative(root, file)}: ${problem}`);
      }
    }
  }
  return problems;
}

function checkImport(
  specifier: string,
  file: string,
  workspace: Workspace,
  allowed: string[],
  isTest: boolean,
): string | null {
  if (specifier.startsWith(".")) {
    const target = relative(workspace.dir, resolve(dirname(file), specifier));
    if (target.startsWith("..")) return `"${specifier}" leaves the package`;
    return isTest ? null : checkFeature(relative(workspace.dir, file), target, specifier);
  }
  if (!INTERNAL.test(specifier)) return null;
  const name = specifier.split("/").slice(0, 2).join("/");
  if (specifier !== name) return `"${specifier}" reaches inside ${name}`;
  if (name === workspace.name) return `"${specifier}" imports its own package`;
  if (name === TEST_ONLY) return isTest ? null : `${name} is for tests only`;
  // Tests may assemble neighbours; shipped code may use only what it declares.
  if (isTest) return null;
  if (!allowed.includes(name)) return `may not import ${name}`;
  if (!workspace.dependencies.includes(name)) return `${name} is not in package.json`;
  return null;
}

/** Code outside `src/features/<name>/` may import only that folder's index. */
function checkFeature(from: string, target: string, specifier: string): string | null {
  const [, feature, inside] = /^src\/features\/([^/]+)(?:\/(.+))?$/.exec(target) ?? [];
  if (!feature || !inside || /^index(\.tsx?)?$/.test(inside)) return null;
  if (from.startsWith(`src/features/${feature}/`)) return null;
  return `"${specifier}" reaches inside feature ${feature}`;
}
