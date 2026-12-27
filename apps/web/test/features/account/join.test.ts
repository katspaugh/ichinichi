import { BlobId, JournalCrypto, RecordStore, type JournalId } from "@ichinichi/contracts";
import { createJournalKey } from "@ichinichi/crypto";
import { layer as journalLayer } from "@ichinichi/journal";
import { runTest } from "@ichinichi/testing";
import { Context, Effect, Exit, Layer, type Scope } from "effect";
import { describe, expect, it, vi } from "vitest";
import {
  catchUp,
  copyJournal,
  countUnsynced,
  moveTo,
  relate,
} from "../../../src/features/account/join";
import {
  DeviceJournals,
  newJournalId,
  notesOf,
  openActive,
} from "../../../src/features/account/journals";
import { DeviceRegistry, infoOf, withInfo } from "../../../src/features/account/registry";
import { LastWords } from "../../../src/features/editor/lastWords";
import { pinnedHabits } from "../../../src/features/habits/list";
import { Notices } from "../../../src/features/notices";
import { day, makeDevice, openJournal, p, textsOf, write, type Device } from "./device";

/** As the editor names them. */
const LAST_WORDS = "ichinichi_unsaved_v1:";

const memoryStorage = () => {
  const kept = new Map<string, string>();
  return {
    get length() {
      return kept.size;
    },
    key: (index: number) => [...kept.keys()][index] ?? null,
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  };
};

/** A browser whose other pages are all closed. Node has locks only since version 24. */
const withLocks = {
  locks: { request: async (_: string, __: object, hold: () => Promise<void>) => hold() },
};

const account = { id: "user-1", email: "ann@example.org" };
const other = { id: "user-2", email: "bob@example.org" };

/** An account's journal on this device, as unlocking it leaves it. */
const addJournal = Effect.fnUntraced(function* (owner = account) {
  const id = yield* newJournalId;
  yield* (yield* DeviceRegistry).change((now) => withInfo(now, id, { account: owner }));
  return yield* (yield* DeviceJournals).create(id, yield* createJournalKey, null);
});

const image = BlobId.make("image-1");
const picture = `<img data-image-id="${image}">`;

/** A device with three local notes, one deleted, and an account's journal with two. */
const prepare = Effect.fnUntraced(function* (device: Device) {
  return yield* device.run(
    Effect.gen(function* () {
      const local = yield* openActive;
      yield* local.blobs.put(image, yield* local.crypto.sealBlob(image, Uint8Array.of(1, 2, 3)), false);
      yield* write(local, "01-03-2024", "only here");
      yield* write(local, "02-03-2024", `both, local ${picture}`);
      const notes = yield* notesOf(local);
      yield* write(local, "03-03-2024", "thrown away");
      yield* notes.write(day("03-03-2024"), { blocks: [] }, yield* notes.read(day("03-03-2024")));
      const cloud = yield* addJournal();
      yield* write(cloud, "02-03-2024", "both, cloud");
      yield* write(cloud, "04-03-2024", "only in the account");
      return { local: local.id, cloud: cloud.id };
    }),
  );
});

const expectWhole = Effect.fnUntraced(function* (device: Device, id: Parameters<typeof openJournal>[0]) {
  yield* device.run(
    Effect.gen(function* () {
      const journal = yield* openJournal(id);
      const texts = yield* textsOf(journal);
      expect(Object.keys(texts).sort()).toEqual(["01-03-2024", "02-03-2024", "04-03-2024"]);
      expect(texts["01-03-2024"]).toBe(p("only here"));
      expect(texts["04-03-2024"]).toBe(p("only in the account"));
      expect(texts["02-03-2024"]).toContain("both, cloud");
      expect(texts["02-03-2024"].match(/both, local/g)).toHaveLength(1);
      expect(yield* (yield* notesOf(journal)).removed(day("03-03-2024"))).toEqual([p("thrown away")]);
      const sealed = yield* journal.blobs.get(image);
      if (!sealed) throw new Error("The image is missing");
      expect([...(yield* journal.crypto.openBlob(image, sealed))]).toEqual([1, 2, 3]);
    }),
  );
});

const localTexts = {
  "01-03-2024": p("only here"),
  "02-03-2024": p(`both, local ${picture}`),
};

const join = (ids: { readonly local: JournalId; readonly cloud: JournalId }) =>
  Effect.gen(function* () {
    const active = yield* openActive;
    if (active.id === ids.cloud) return;
    yield* moveTo(active, yield* openJournal(ids.cloud), account, true);
  });

describe("databases of a device", () => {
  it("are separate for each journal", () =>
    runTest(
      Effect.gen(function* () {
        const device = yield* makeDevice;
        const { local, cloud } = yield* prepare(device);
        yield* device.run(
          Effect.gen(function* () {
            expect(yield* textsOf(yield* openJournal(local))).toEqual(localTexts);
            expect(Object.keys(yield* textsOf(yield* openJournal(cloud)))).toHaveLength(2);
          }),
        );
      }),
    ));

  it("two tabs that start at once show the same journal", () =>
    runTest(
      Effect.gen(function* () {
        const device = yield* makeDevice;
        const start = device.run(Effect.map(openActive, ({ id }) => id));
        const [one, two] = yield* Effect.all([start, start], { concurrency: "unbounded" });
        expect(one).toBe(two);
        expect(yield* start).toBe(one);
      }),
    ));

  it("have ids that the server accepts", () =>
    runTest(
      Effect.gen(function* () {
        expect(yield* newJournalId).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
      }),
    ));
});

describe("joining the notes on this device with those of an account", () => {
  it("keeps both, stopped after any write and tried again", () =>
    runTest(
      Effect.gen(function* () {
        // How many writes there are, from an undisturbed run.
        const calm = yield* makeDevice;
        const ids = yield* prepare(calm);
        const before = calm.writes();
        yield* calm.run(join(ids));
        const steps = calm.writes() - before;
        expect(steps).toBeGreaterThan(5);
        yield* expectWhole(calm, ids.cloud);

        for (let stop = 1; stop <= steps; stop++) {
          const device = yield* makeDevice;
          const { local, cloud } = yield* prepare(device);
          device.stopAfter(stop);
          const exit = yield* Effect.exit(device.run(join({ local, cloud })));
          expect(Exit.isFailure(exit)).toBe(true);
          device.stopAfter(Infinity);

          // Both can be read, and the app still shows one of them.
          yield* device.run(
            Effect.gen(function* () {
              expect(yield* textsOf(yield* openJournal(local))).toEqual(localTexts);
              const texts = yield* textsOf(yield* openJournal(cloud));
              expect(texts["04-03-2024"]).toBe(p("only in the account"));
              expect(texts["02-03-2024"]).toContain("both, cloud");
              expect((yield* openActive).id).toBe(stop < steps ? local : cloud);
            }),
          );
          yield* device.run(join({ local, cloud }));
          yield* expectWhole(device, cloud);
        }
      }), { seconds: 25 }), 30_000);

  it("leaves the old journal as it was", () =>
    runTest(
      Effect.gen(function* () {
        const device = yield* makeDevice;
        const { local, cloud } = yield* prepare(device);
        const revisions = device.run(
          Effect.gen(function* () {
            return yield* (yield* openJournal(local)).records.list;
          }),
        );
        const before = yield* revisions;
        yield* device.run(join({ local, cloud }));
        expect(yield* revisions).toEqual(before);
      }),
    ));

  it("brings over what a tab that did not know writes later, however late", () =>
    runTest(
      Effect.gen(function* () {
        const device = yield* makeDevice;
        const { local, cloud } = yield* prepare(device);
        const start = device.run(
          Effect.gen(function* () {
            const active = yield* openActive;
            expect(active.id).toBe(cloud);
            return yield* catchUp(active, yield* notesOf(active));
          }),
        );
        yield* device.run(join({ local, cloud }));
        for (const late of ["05-03-2024", "06-03-2024"]) {
          yield* device.run(
            Effect.gen(function* () {
              yield* write(yield* openJournal(local), late, "late words");
            }),
          );
          expect(yield* start).toBe(0);
          const texts = yield* device.run(Effect.flatMap(openActive, textsOf));
          expect(texts[late]).toBe(p("late words"));
        }
      }),
    ));

  it("brings over the last words of a page that closed while the notes moved", () =>
    runTest(
      Effect.gen(function* () {
        vi.stubGlobal("localStorage", memoryStorage());
        vi.stubGlobal("navigator", withLocks);
        yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllGlobals()));
        const device = yield* makeDevice;
        const { local, cloud } = yield* prepare(device);
        const note = day("07-03-2024");
        const keepWords = Effect.fnUntraced(function* (blocks: ReadonlyArray<string>) {
          const { records, crypto } = yield* openJournal(local);
          const context = yield* Layer.build(
            LastWords.layer.pipe(
              Layer.provide(Notices.layer),
              Layer.provide(journalLayer),
              Layer.provide([Layer.succeed(RecordStore, records), Layer.succeed(JournalCrypto, crypto)]),
            ),
          );
          const unsaved = { day: note, blocks, base: null, sent: null };
          expect(Context.get(context, LastWords).keep([unsaved])).toBe(true);
        });
        const start = device.run(
          Effect.gen(function* () {
            const active = yield* openActive;
            expect(active.id).toBe(cloud);
            const left = yield* catchUp(active, yield* notesOf(active));
            return { left, texts: yield* textsOf(active) };
          }),
        );

        yield* device.run(keepWords([p("last words")]));
        yield* device.run(join({ local, cloud }));

        // A browser without locks cannot tell whether that page is still open, so they stay.
        vi.stubGlobal("navigator", {});
        expect((yield* start).texts["07-03-2024"]).toBeUndefined();
        expect(localStorage.length).toBe(1);
        expect(yield* device.run(Effect.flatMap(openJournal(local), textsOf))).toEqual(localTexts);
        vi.stubGlobal("navigator", withLocks);

        const { left, texts } = yield* start;
        expect(left).toBe(0);
        expect(texts["07-03-2024"]).toBe(p("last words"));
        expect(localStorage.length).toBe(0);
      }),
    ));

  /** Pins habits in the journals of a device, joins them, and reads the account's list. */
  const joinHabits = (mine: string[] | null, theirs: string[] | null, spoil?: "local" | "cloud") =>
    Effect.gen(function* () {
      vi.stubGlobal("localStorage", memoryStorage());
      yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllGlobals()));
      localStorage.setItem("dailynote_pinned_habits_v1", JSON.stringify(["old"]));
      const device = yield* makeDevice;
      const ids = yield* prepare(device);
      const listOf = (id: JournalId) =>
        Effect.flatMap(openJournal(id), ({ crypto }) =>
          Effect.provideService(pinnedHabits, JournalCrypto, crypto),
        );
      const pin = Effect.fnUntraced(function* (which: "local" | "cloud", names: string[] | null) {
        const list = yield* listOf(ids[which]);
        if (names) yield* list.write(names);
        if (spoil === which) localStorage.setItem(list.key, "damaged");
      });
      yield* device.run(Effect.andThen(pin("local", mine), pin("cloud", theirs)));
      yield* device.run(join(ids));
      yield* expectWhole(device, ids.cloud);
      return yield* device.run(
        Effect.gen(function* () {
          const list = yield* listOf(ids.cloud);
          return localStorage.getItem(list.key) === "damaged" ? "damaged" : yield* list.read;
        }),
      );
    });

  it.each([
    ["takes them along", ["run", "read"], null, ["run", "read"]],
    ["adds them to those of the account", ["run", "read"], ["read", "swim"], ["read", "swim", "run"]],
    ["remembers that all were given up", [], null, []],
    ["adds the list of the current app if it was shown until now", null, ["swim"], ["swim", "old"]],
    ["stores nothing if there is nothing", null, null, null],
  ])("pinned habits: %s", (_, mine, theirs, after) =>
    runTest(Effect.map(joinHabits(mine, theirs), (list) => expect(list).toEqual(after))));

  it("moves the notes even if pinned habits cannot be read, and keeps their list", () =>
    runTest(
      Effect.gen(function* () {
        expect(yield* joinHabits(["run"], ["swim"], "local")).toEqual(["swim"]);
        expect(yield* joinHabits(["run"], ["swim"], "cloud")).toBe("damaged");
      }),
    ));

  it("counts last words that cannot be read, and keeps them", () =>
    runTest(
      Effect.gen(function* () {
        vi.stubGlobal("localStorage", memoryStorage());
        vi.stubGlobal("navigator", withLocks);
        yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllGlobals()));
        const device = yield* makeDevice;
        const { local, cloud } = yield* prepare(device);
        yield* device.run(join({ local, cloud }));
        const prefix = yield* device.run(
          Effect.flatMap(openJournal(local), ({ crypto }) => crypto.recordIdFor("last-words")),
        );
        localStorage.setItem(`${LAST_WORDS}${prefix}:x`, "damaged");
        const left = yield* device.run(
          Effect.gen(function* () {
            const active = yield* openActive;
            return yield* catchUp(active, yield* notesOf(active));
          }),
        );
        expect(left).toBe(1);
        expect(localStorage.length).toBe(1);
      }),
    ));

  it("does not bring back what was deleted since", () =>
    runTest(
      Effect.gen(function* () {
        const device = yield* makeDevice;
        const { local, cloud } = yield* prepare(device);
        yield* device.run(join({ local, cloud }));
        yield* device.run(
          Effect.gen(function* () {
            const active = yield* openActive;
            const notes = yield* notesOf(active);
            const first = day("01-03-2024");
            yield* notes.write(first, { blocks: [] }, yield* notes.read(first));
            yield* catchUp(active, notes);
            expect(yield* notes.read(first)).toBeNull();
            // Even a complete second copy changes nothing.
            yield* copyJournal(yield* openJournal(local), active, notes, {});
            expect(yield* notes.read(first)).toBeNull();
          }),
        );
      }),
    ));

  it("copies a note that names an image by an odd id, which can be no image", () =>
    Effect.gen(function* () {
      const device = yield* makeDevice;
      const { local, cloud } = yield* prepare(device);
      const odd = `odd <img data-image-id="../x">`;
      yield* device.run(
        Effect.gen(function* () {
          const [from, to] = [yield* openJournal(local), yield* openJournal(cloud)];
          yield* write(from, "05-03-2024", odd);
          const { left } = yield* copyJournal(from, to, yield* notesOf(to), {});
          expect(left).toEqual([]);
          expect((yield* textsOf(to))["05-03-2024"]).toBe(p(odd));
        }),
      );
    }).pipe(runTest));

  it("copies the readable notes and counts the others", () =>
    runTest(
      Effect.gen(function* () {
        const device = yield* makeDevice;
        const { local, cloud } = yield* prepare(device);
        yield* device.run(
          Effect.gen(function* () {
            const journal = yield* openJournal(local);
            const id = yield* journal.crypto.recordIdFor("note:07-03-2024");
            const sealed = yield* journal.crypto.seal(id, "x");
            yield* journal.records.writeLocal(id, { ...sealed, ciphertext: Uint8Array.of(1) }, 0);
          }),
        );
        yield* device.run(join({ local, cloud }));
        yield* expectWhole(device, cloud);
        yield* device.run(
          Effect.gen(function* () {
            const active = yield* openActive;
            expect(yield* catchUp(active, yield* notesOf(active))).toBe(1);
          }),
        );
      }),
    ));

  it("takes along what had joined the old journal", () =>
    runTest(
      Effect.gen(function* () {
        const device = yield* makeDevice;
        const { local, cloud } = yield* prepare(device);
        yield* device.run(join({ local, cloud }));
        const newest = yield* device.run(
          Effect.gen(function* () {
            const next = yield* addJournal();
            yield* moveTo(yield* openActive, next, account, true);
            yield* write(yield* openJournal(local), "08-03-2024", "very late");
            return next.id;
          }),
        );
        yield* device.run(
          Effect.gen(function* () {
            const active = yield* openActive;
            expect(active.id).toBe(newest);
            yield* catchUp(active, yield* notesOf(active));
            expect((yield* textsOf(active))["08-03-2024"]).toBe(p("very late"));
          }),
        );
        yield* expectWholeWith(device, newest);
      }),
    ));
});

/** As `expectWhole`, for a journal that has more days. */
const expectWholeWith = Effect.fnUntraced(function* (device: Device, id: Parameters<typeof openJournal>[0]) {
  const texts = yield* device.run(Effect.flatMap(openJournal(id), textsOf));
  expect(texts).toMatchObject({
    "01-03-2024": p("only here"),
    "04-03-2024": p("only in the account"),
  });
});

describe("what happens to the journal on screen", () => {
  const relation = <E>(prepared: Effect.Effect<unknown, E, DeviceRegistry | DeviceJournals | Scope.Scope>) =>
    runTest(
      Effect.gen(function* () {
        const device = yield* makeDevice;
        return yield* device.run(
          Effect.gen(function* () {
            yield* openActive;
            yield* prepared;
            const target = yield* addJournal();
            return yield* relate(yield* openActive, target.id, account);
          }),
        );
      }),
    );

  it("nothing is asked when it has no notes", async () => {
    expect(await relation(Effect.void)).toEqual({ _tag: "Empty" });
  });

  it("notes of nobody need the user's word", async () => {
    const written = Effect.flatMap(openActive, (journal) => write(journal, "01-03-2024", "mine"));
    expect(await relation(written)).toEqual({ _tag: "Local", notes: 1, deleted: 0 });
  });

  it("so do deleted notes, since their text can be restored", async () => {
    const deleted = Effect.gen(function* () {
      const active = yield* openActive;
      yield* write(active, "01-03-2024", "secret");
      const notes = yield* notesOf(active);
      const first = day("01-03-2024");
      yield* notes.write(first, { blocks: [] }, yield* notes.read(first));
    });
    expect(await relation(deleted)).toEqual({ _tag: "Local", notes: 0, deleted: 1 });
  });

  it("a journal of someone else is put aside, with its unsynced notes counted", async () => {
    const foreign = Effect.gen(function* () {
      const active = yield* openActive;
      yield* write(active, "01-03-2024", "theirs");
      yield* (yield* DeviceRegistry).change((now) => withInfo(now, active.id, { account: other }));
    });
    expect(await relation(foreign)).toEqual({ _tag: "Foreign", email: other.email, unsynced: 1 });
  });

  it("an older journal of the same account is joined", async () => {
    const older = Effect.gen(function* () {
      const active = yield* openActive;
      yield* (yield* DeviceRegistry).change((now) => withInfo(now, active.id, { account }));
    });
    expect(await relation(older)).toEqual({ _tag: "Older" });
  });

  it("notes of another account are never copied, whoever asks", () =>
    runTest(
      Effect.gen(function* () {
        const device = yield* makeDevice;
        const { local, cloud } = yield* prepare(device);
        yield* device.run(
          Effect.gen(function* () {
            const registry = yield* DeviceRegistry;
            // Another tab gave the notes to somebody else after this one had looked.
            yield* registry.change((now) => withInfo(now, local, { account: other }));
            const target = yield* openJournal(cloud);
            const error = yield* Effect.flip(moveTo(yield* openActive, target, account, true));
            expect(error._tag).toBe("OwnedByOther");
            expect(Object.keys(yield* textsOf(target))).toEqual(["02-03-2024", "04-03-2024"]);
            expect((yield* registry.read).active).toBe(local);

            yield* registry.change((now) => ({
              ...withInfo(now, local, { joinedTo: cloud }),
              active: cloud,
            }));
            yield* catchUp(target, yield* notesOf(target));
            expect(Object.keys(yield* textsOf(target))).toHaveLength(2);
          }),
        );
      }),
    ));

  it("putting one aside also needs a target that is the account's", () =>
    runTest(
      Effect.gen(function* () {
        const device = yield* makeDevice;
        const { cloud } = yield* prepare(device);
        yield* device.run(
          Effect.gen(function* () {
            const registry = yield* DeviceRegistry;
            const active = yield* openActive;
            const target = yield* openJournal(cloud);
            const error = yield* Effect.flip(moveTo(active, target, other, false));
            expect(error._tag).toBe("OwnedByOther");
            expect((yield* registry.read).active).toBe(active.id);

            yield* registry.change((now) => withInfo(now, cloud, { account: null }));
            yield* moveTo(active, target, other, false);
            expect(infoOf(yield* registry.read, cloud).account).toEqual(other);
          }),
        );
      }),
    ));

  it("notes left behind by signing out come back with the account", () =>
    runTest(
      Effect.gen(function* () {
        const device = yield* makeDevice;
        const { local, cloud } = yield* prepare(device);
        yield* device.run(
          Effect.gen(function* () {
            const registry = yield* DeviceRegistry;
            // Marked for the account, but it never reached the server.
            yield* registry.change((now) => ({ ...withInfo(now, local, { account }), active: null }));
            const fresh = yield* openActive;
            expect(yield* relate(fresh, cloud, account)).toEqual({ _tag: "Empty" });
            yield* moveTo(fresh, yield* openJournal(cloud), account, true);
          }),
        );
        yield* device.run(
          Effect.gen(function* () {
            const active = yield* openActive;
            yield* catchUp(active, yield* notesOf(active));
          }),
        );
        yield* expectWhole(device, cloud);
      }),
    ));

  it("putting one aside changes nothing in it", () =>
    runTest(
      Effect.gen(function* () {
        const device = yield* makeDevice;
        const { local, cloud } = yield* prepare(device);
        yield* device.run(
          Effect.gen(function* () {
            yield* moveTo(yield* openActive, yield* openJournal(cloud), account, false);
            expect((yield* openActive).id).toBe(cloud);
            expect(yield* textsOf(yield* openJournal(local))).toEqual(localTexts);
            expect(infoOf(yield* (yield* DeviceRegistry).read, local).joinedTo).toBeNull();
            expect(yield* countUnsynced(yield* openJournal(local))).toBe(3);
          }),
        );
      }),
    ));
});
