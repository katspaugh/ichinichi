import { Effect } from "effect";
import { BlobId, RecordId } from "@ichinichi/contracts";
import { envelope, runTest } from "@ichinichi/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openDatabase } from "../src/database";
import { freshName, getAllRaw, getRaw, openRaw, openTab, putRaw, serverRecord } from "./helpers";

const id = RecordId.make("r1");
const blobId = BlobId.make("b1");

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("storage", () => {
  it("is still there after a restart", () =>
    runTest(Effect.gen(function* () {
      const name = freshName();
      const [local, image, theirs] = [envelope("text"), envelope("image"), serverRecord("r2")];
      yield* Effect.scoped(Effect.gen(function* () {
        const { records, blobs } = yield* openTab(name);
        yield* records.writeLocal(id, local, 0);
        yield* records.receive([theirs], "c1");
        yield* blobs.put(blobId, image, false);
      }));
      const { records, blobs } = yield* openTab(name);
      expect(yield* records.list).toMatchObject([{ local }, { incoming: theirs }]);
      expect(yield* records.listPending).toEqual([id]);
      expect(yield* records.cursor).toBe("c1");
      expect(yield* blobs.get(blobId)).toEqual(image);
      expect(yield* blobs.listPending).toEqual([blobId]);
    })));

  it("stores nothing of a page that does not fit", () =>
    runTest(Effect.gen(function* () {
      const { records } = yield* openTab(freshName());
      const original: (...args: never[]) => IDBRequest = IDBObjectStore.prototype.put;
      let puts = 0;
      vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (
        this: IDBObjectStore,
        ...args: unknown[]
      ) {
        if (++puts === 2) throw new DOMException("no space", "QuotaExceededError");
        return Reflect.apply(original, this, args);
      });
      const page = [serverRecord("r1"), serverRecord("r2")];
      expect(yield* Effect.flip(records.receive(page, "c1"))).toMatchObject({ _tag: "StoreFull" });
      expect(yield* records.list).toEqual([]);
      expect(yield* records.cursor).toBeNull();
    })));

  // Firefox was seen to store half a page when a tab was closed between two writes.
  it("finishes reading before it writes a page", () =>
    runTest(Effect.gen(function* () {
      const { records } = yield* openTab(freshName());
      const calls: string[] = [];
      for (const method of ["get", "put"] as const) {
        const original: (...args: never[]) => IDBRequest = IDBObjectStore.prototype[method];
        vi.spyOn(IDBObjectStore.prototype, method).mockImplementation(function (
          this: IDBObjectStore,
          ...args: unknown[]
        ) {
          calls.push(method);
          return Reflect.apply(original, this, args);
        });
      }
      yield* records.receive(["r1", "r2", "r3"].map((name) => serverRecord(name)), "c1");
      expect(calls).toEqual(["get", "get", "get", "put", "put", "put", "put"]);
    })));

  it("keeps what a newer app sealed", () =>
    runTest(Effect.gen(function* () {
      const { records, blobs } = yield* openTab(freshName());
      const newer = { ...envelope(), v: 2 };
      yield* records.receive([{ recordId: id, seq: 1, envelope: newer }]);
      yield* blobs.put(blobId, newer, true);
      expect((yield* records.get(id))?.incoming?.envelope).toEqual(newer);
      expect(yield* blobs.get(blobId)).toEqual(newer);
      expect(yield* records.damaged).toEqual([]);
    })));

  // Every kind of name in src/storage: accountStore, vault, legacyIDBSource, rxdb/database.
  it.each([
    "dailynotes-unified",
    "dailynotes-vault",
    "dailynote-2",
    "ichinichi-user",
    "rxdb-dexie-ichinichi-user--0--notes",
  ])("cannot open %s, which belongs to the current app", (name) =>
    runTest(Effect.gen(function* () {
      yield* openTab(name);
      const databases = yield* Effect.promise(() => indexedDB.databases());
      const names = databases.map((database) => database.name);
      expect(names).toContain(`sealed-journal/${name}`);
      expect(names).not.toContain(name);
    })),
  );

  it.each(["indexedDB", "BroadcastChannel"])("says so when %s is unavailable", (api) =>
    runTest(Effect.gen(function* () {
      vi.stubGlobal(api, undefined);
      expect(yield* Effect.flip(openTab(freshName()))).toMatchObject({ _tag: "StoreUnavailable" });
    })),
  );

  it("says so when it is full, and keeps what was there", () =>
    runTest(Effect.gen(function* () {
      const { records } = yield* openTab(freshName());
      const { local } = yield* records.writeLocal(id, envelope("old"), 0);
      vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
        throw new DOMException("no space", "QuotaExceededError");
      });
      const error = yield* Effect.flip(records.writeLocal(id, envelope("new"), 1));
      expect(error._tag).toBe("StoreFull");
      expect((yield* records.get(id))?.local).toEqual(local);
    })));
});

describe("damaged rows", () => {
  const bad = { recordId: "bad", revision: 1, local: "not an envelope", pending: 1 };
  const withDamage = Effect.gen(function* () {
    const name = freshName();
    const tab = yield* openTab(name);
    yield* tab.records.writeLocal(id, envelope(), 0);
    yield* putRaw(name, "records", bad);
    return { name, ...tab };
  });

  it("are named, and do not hide the others", () =>
    runTest(Effect.gen(function* () {
      const { records } = yield* withDamage;
      expect((yield* records.list).map((record) => record.recordId)).toEqual([id]);
      expect(yield* records.damaged).toEqual(["bad"]);
      const error = yield* Effect.flip(records.get(RecordId.make("bad")));
      expect(error).toMatchObject({ _tag: "StoreDamaged", id: "bad" });
    })));

  it("are named even without a proper key, and even if the browser cannot read them", () =>
    runTest(Effect.gen(function* () {
      const { name, records } = yield* withDamage;
      yield* putRaw(name, "records", { recordId: 7 });
      expect((yield* records.list).map((record) => record.recordId)).toEqual([id]);
      expect(yield* records.damaged).toEqual(["7", "bad"]);

      const unreadable = () => {
        throw new DOMException("cannot read the value", "DataError");
      };
      const original: (...args: never[]) => IDBRequest = IDBObjectStore.prototype.get;
      vi.spyOn(IDBObjectStore.prototype, "getAll").mockImplementation(unreadable);
      vi.spyOn(IDBObjectStore.prototype, "get").mockImplementation(function (
        this: IDBObjectStore,
        key: unknown,
      ) {
        return key === "bad" ? unreadable() : Reflect.apply(original, this, [key]);
      });
      expect((yield* records.list).map((record) => record.recordId)).toEqual([id]);
      expect(yield* records.damaged).toEqual(["7", "bad"]);
    })));

  it("are not offered for a push", () =>
    runTest(Effect.gen(function* () {
      const { records } = yield* withDamage;
      expect(yield* records.listPending).toEqual([id]);
    })));

  it("are not written over by an edit or a push", () =>
    runTest(Effect.gen(function* () {
      const { name, records } = yield* withDamage;
      const badId = RecordId.make("bad");
      const errors = [
        yield* Effect.flip(records.writeLocal(badId, envelope(), 0)),
        yield* Effect.flip(records.startPush(badId)),
        yield* Effect.flip(records.settlePush(serverRecord("bad", 9))),
      ];
      expect(errors.map((error) => error._tag)).toEqual(Array(3).fill("StoreDamaged"));
      expect(yield* getRaw(name, "records", "bad")).toEqual(bad);
    })));

  it("make way for the healthy version from the server, but are kept", () =>
    runTest(Effect.gen(function* () {
      const { name, records } = yield* withDamage;
      const page = [serverRecord("bad"), serverRecord("r2")];
      yield* records.receive(page, "c1");
      const restored = yield* records.get(RecordId.make("bad"));
      expect(restored).toMatchObject({ local: null, incoming: page[0] });
      expect((yield* records.get(RecordId.make("r2")))?.incoming).toEqual(page[1]);
      expect(yield* records.cursor).toBe("c1");
      expect(yield* records.damaged).toEqual([]);
      expect(yield* getAllRaw(name, "damagedRecords")).toEqual([bad]);

      yield* records.receive(page, "c1");
      expect(yield* records.get(RecordId.make("bad"))).toEqual(restored);
      expect(yield* getAllRaw(name, "damagedRecords")).toEqual([bad]);
    })));

  it("start the download again if it is the cursor", () =>
    runTest(Effect.gen(function* () {
      const { name, records } = yield* withDamage;
      yield* putRaw(name, "values", 7, "cursor");
      expect(yield* records.cursor).toBeNull();
      yield* records.receive([], "c2");
      expect(yield* records.cursor).toBe("c2");
    })));

  it("are reported for blobs", () =>
    runTest(Effect.gen(function* () {
      const { name, blobs } = yield* withDamage;
      yield* putRaw(name, "blobs", { v: 9 }, blobId);
      expect(yield* Effect.flip(blobs.get(blobId))).toMatchObject({ _tag: "StoreDamaged", id: "b1" });
    })));
});

describe("app versions", () => {
  it("does not touch storage written by a newer version", () =>
    runTest(Effect.gen(function* () {
      const name = freshName();
      yield* Effect.scoped(openRaw(name, 99));
      expect(yield* Effect.flip(openTab(name))).toMatchObject({ _tag: "StoreOutdated" });
    })));

  it("makes way for a newer version, and says so afterwards", () =>
    runTest(Effect.gen(function* () {
      const name = freshName();
      const { records } = yield* openTab(name);
      const { local } = yield* records.writeLocal(id, envelope(), 0);
      yield* openRaw(name, 99);
      expect(yield* Effect.flip(records.writeLocal(id, envelope(), 1))).toMatchObject({
        _tag: "StoreOutdated",
      });
      expect(yield* getRaw(name, "records", id)).toMatchObject({ local });
    })));

  it("keeps everything when a later version opens the storage", () =>
    runTest(Effect.gen(function* () {
      const name = freshName();
      const { records } = yield* openTab(name);
      const { local } = yield* records.writeLocal(id, envelope(), 0);
      const later = yield* openDatabase(name, 2);
      later.close();
      expect(yield* getRaw(name, "records", id)).toMatchObject({ local });
    })));

  it("waits for an older tab that is just finishing", () =>
    runTest(Effect.gen(function* () {
      const name = freshName();
      const older = yield* openRaw(name, 1);
      older.onversionchange = () => setTimeout(() => older.close(), 100);
      const db = yield* Effect.acquireRelease(openDatabase(name, 2), (db) =>
        Effect.sync(() => db.close()),
      );
      expect(db.version).toBe(2);
    })));

  it("says so when an older tab is in the way, and gives up the upgrade", () =>
    runTest(Effect.gen(function* () {
      const name = freshName();
      const older = yield* openRaw(name, 1);
      expect(yield* Effect.flip(openDatabase(name, 2))).toMatchObject({ _tag: "StoreBlocked" });
      // The first request is still queued, so the browser says nothing about this one.
      const again = openDatabase(name, 2, { whenBlocked: 100, whenSilent: 300 });
      expect(yield* Effect.flip(again)).toMatchObject({ _tag: "StoreBlocked" });
      older.close();
      expect((yield* openRaw(name)).version).toBe(1);
    })));
});
