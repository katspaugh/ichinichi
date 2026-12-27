import { runTest } from "@ichinichi/testing";
import { expect, it, vi } from "vitest";
import { findTraces, HAS_SIGNED_IN } from "../src/traces";
import { forbidWrites, golden, installDevice } from "./oldApp";

const NOTES = "rxdb-dexie-ichinichi-local--1--notes";

/** What is found on a device with some of the old app's databases, and its flag or not. */
async function find(names: ReadonlyArray<string>, hasFlag = false, change?: () => void) {
  await installDevice({
    localStorage: hasFlag ? { [HAS_SIGNED_IN]: "1" } : {},
    databases: names.map((name) => ({ name, version: 1, stores: [] })),
  });
  change?.();
  return runTest(findTraces);
}

it("finds nothing where the old app was never used", async () => {
  expect(await find([])).toBeNull();
  // The new app's own, and what else is stored at this address.
  expect(await find(["sealed-journal/a", "journals-of-this-device", "dailynote-x"])).toBeNull();
});

it.each(["dailynotes-unified", "dailynote-2", NOTES, "rxdb-dexie-ichinichi-u--0--images"])(
  "finds the old database %s",
  async (name) => {
    expect(await find([name])).toEqual({ hasSignedIn: false });
  },
);

it("finds the flag of somebody who has signed in, with or without databases", async () => {
  expect(await find([], true)).toEqual({ hasSignedIn: true });
  expect(await find([NOTES], true)).toEqual({ hasSignedIn: true });
});

it.each<[string, () => void]>([
  ["is not there", () => vi.stubGlobal("indexedDB", { open: () => undefined })],
  ["fails", () => void vi.spyOn(indexedDB, "databases").mockRejectedValue(new Error("no"))],
  [
    "never answers",
    () => void vi.spyOn(indexedDB, "databases").mockReturnValue(new Promise(() => {})),
  ],
])("goes by the flag if the list of databases %s", async (what, change) => {
  expect(await find([NOTES], true, change)).toEqual({ hasSignedIn: true });
  if (what !== "never answers") expect(await find([NOTES], false, change)).toBeNull();
});

it("works where the browser refuses the settings too", async () => {
  const refuse = () =>
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("denied");
      },
    });
  expect(await find([NOTES], false, refuse)).toEqual({ hasSignedIn: false });
});

it("only looks: it opens nothing and writes nothing", async () => {
  await installDevice(golden());
  const attempts = forbidWrites();
  const open = vi.spyOn(indexedDB, "open");
  expect(await runTest(findTraces)).toEqual({ hasSignedIn: true });
  expect(open).not.toHaveBeenCalled();
  expect(attempts).toEqual([]);
});
