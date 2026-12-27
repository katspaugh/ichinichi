import { IDBCursor } from "fake-indexeddb";
import { Effect, Layer, Redacted } from "effect";
import { beforeEach, describe, expect, it } from "vitest";
import { importJournals, readCloud, readDevice } from "../src/reader";
import {
  CLOUD_PASSWORD,
  EMAIL,
  forbidWrites,
  golden,
  IMPORT_TIMEOUT,
  installDevice,
  installServer,
  LOCAL_PASSWORD,
  newJournal,
  rowsOf,
  runImport,
  SERVER,
  snapshot,
} from "./oldApp";

/**
 * The old databases, tables and files may be the only copy of somebody's diary. A
 * whole import must not write, delete or upgrade anything there.
 */
it.each([
  [
    "everything can be opened",
    10,
    (old: ReturnType<typeof golden>) => {
      const edit = { date: "11-03-2026", base: "", content: "<p>not in the database</p>" };
      old.localStorage["dailynote_unsaved_edit_v1_ichinichi-local_11-03-2026_tab"] =
        JSON.stringify(edit);
    },
  ],
  [
    "keys, rows and files are damaged or gone",
    7,
    (old: ReturnType<typeof golden>) => {
      rowsOf(old, "dailynotes-vault", "keys").length = 0;
      rowsOf(old, "dailynotes-unified", "images").length = 0;
      rowsOf(old, "dailynotes-unified", "notes")[0].value.ciphertext = "";
      old.cloud.keyrings.length = 0;
      old.cloud.files = {};
    },
  ],
])(
  "an import changes nothing in the old app when %s",
  async (_name, days, change) => {
    const old = golden();
    change(old);
    await installDevice(old);
    const cloudBefore = structuredClone(old.cloud);
    const { refused } = installServer(old.cloud);
    const before = await snapshot();
    const attempts = forbidWrites();

    await runImport(
      Effect.gen(function* () {
        const device = yield* readDevice(Redacted.make(LOCAL_PASSWORD));
        const cloud = yield* readCloud(SERVER, EMAIL, Redacted.make(CLOUD_PASSWORD), device.keys);
        const services = yield* Layer.build(newJournal());
        for (let run = 0; run < 2; run++) {
          const report = yield* Effect.provide(
            importJournals([...device.journals, cloud]),
            services,
          );
          // Or else this test would be about nothing.
          expect(report.imported).toHaveLength(run === 0 ? days : 0);
        }
      }),
    );

    expect(attempts).toEqual([]);
    expect(refused).toEqual([]);
    expect(old.cloud).toEqual(cloudBefore);
    expect(await snapshot()).toEqual(before);
  },
  IMPORT_TIMEOUT,
);

const openDatabase = (name: string) =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

describe("the check above notices", () => {
  let attempts: string[];
  let db: IDBDatabase;
  beforeEach(async () => {
    await installDevice(golden());
    attempts = forbidWrites();
    db = await openDatabase("dailynotes-unified");
  });

  const store = () => db.transaction("notes", "readonly").objectStore("notes");

  it.each<[string, () => unknown]>([
    ["put", () => store().put({})],
    ["add", () => store().add({})],
    ["delete", () => store().delete("a")],
    ["clear", () => store().clear()],
    ["readwrite transaction", () => db.transaction("notes", "readwrite")],
    ["deleteDatabase", () => indexedDB.deleteDatabase("dailynotes-unified")],
    ["open with a version", () => indexedDB.open("dailynotes-unified", 5)],
    ["setItem", () => localStorage.setItem("a", "b")],
    ["removeItem", () => localStorage.removeItem("a")],
    ["clear", () => localStorage.clear()],
    ["createIndex", () => store().createIndex("a", "a")],
    ["deleteIndex", () => store().deleteIndex("a")],
    ["update", () => IDBCursor.prototype.update({})],
    ["delete", () => IDBCursor.prototype.delete()],
    ["createObjectStore", () => db.createObjectStore("a")],
    ["deleteObjectStore", () => db.deleteObjectStore("notes")],
  ])("%s", (what, act) => {
    expect(act).toThrow("Forbidden");
    expect(attempts).toEqual([what]);
  });

  it("the creation of a database that is not there", async () => {
    await openDatabase("missing");
    expect(attempts).toEqual(["upgrade"]);
  });

  it("a request that could write to the server", async () => {
    const { refused } = installServer(golden().cloud);
    await fetch(`${SERVER.url}/rest/v1/user_keyrings`, { method: "POST" });
    expect(refused).toEqual(["POST /rest/v1/user_keyrings"]);
  });
});

it("the snapshots notice a change", async () => {
  await installDevice(golden());
  const before = await snapshot();
  const db = await openDatabase("dailynotes-unified");
  const request = db.transaction("notes", "readwrite").objectStore("notes").delete("01-03-2026");
  await new Promise((resolve) => (request.onsuccess = resolve));
  db.close();
  expect(await snapshot()).not.toEqual(before);
});
