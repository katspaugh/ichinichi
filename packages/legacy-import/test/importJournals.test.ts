import {
  BlobStore,
  type Envelope,
  JournalCrypto,
  JournalId,
  RecordStore,
  StoreFull,
} from "@ichinichi/contracts";
import { parseDay, type Day, type Note, type Weather } from "@ichinichi/core";
import { createJournalKey, layer as realCrypto } from "@ichinichi/crypto";
import { Journal } from "@ichinichi/journal";
import { makeMemoryServer, runTest, syncOnce } from "@ichinichi/testing";
import { Context, Effect, Layer, Redacted, type Scope } from "effect";
import { describe, expect, it } from "vitest";
import type { Problem } from "../src/index";
import { importJournals, readCloud, readDevice } from "../src/reader";
import { CannotRead, damagedImage, type OldImage, type OldJournal } from "../src/oldJournal";
import {
  CLOUD_PASSWORD,
  EMAIL,
  golden,
  IMPORT_TIMEOUT,
  installDevice,
  installServer,
  memoryBlobs,
  newJournal,
  oldImage,
  oldJournal,
  oldNote,
  runImport,
  SERVER,
} from "./oldApp";

const day = (text: string) => parseDay(text) as Day;
const FIRST = day("01-03-2026");
const SECOND = day("02-03-2026");

type Services = Journal | JournalCrypto | RecordStore | BlobStore;

const withJournal = <A, E>(
  body: Effect.Effect<A, E, Services | Scope.Scope>,
  blobs = memoryBlobs().service,
) =>
  runTest(
    Effect.flatMap(Layer.build(newJournal(blobs)), (services) => Effect.provide(body, services)),
  );

const read = (one: Day) => Effect.flatMap(Journal, (journal) => journal.read(one));
const blocksOf = (one: Day) => Effect.map(read(one), (note) => note?.blocks ?? null);
const write = (one: Day, ...blocks: string[]) =>
  Effect.gen(function* () {
    const journal = yield* Journal;
    return yield* journal.write(one, { blocks }, yield* journal.read(one));
  });
/** Everything stored. Equal before and after means that nothing was written. */
const stored = Effect.flatMap(RecordStore, (store) => store.list);

const simple = oldJournal({
  notes: [oldNote(FIRST, "<p>one</p><p>two</p>"), oldNote(SECOND, "<p>three</p>")],
});
const tags = (problems: ReadonlyArray<Problem>) => problems.map(({ _tag }) => _tag);

describe("a first run", () => {
  it(
    "brings over a whole device and account, sealed with the real crypto",
    async () => {
      await installDevice(golden());
      const server = installServer(golden().cloud);
      const { puts, service } = memoryBlobs();
      await runImport(
        Effect.gen(function* () {
          const key = yield* createJournalKey;
          const services = yield* Layer.build(
            newJournal(service, realCrypto(JournalId.make("j"), key)),
          );
          yield* Effect.gen(function* () {
            const device = yield* readDevice();
            const cloud = yield* readCloud(
              SERVER,
              EMAIL,
              Redacted.make(CLOUD_PASSWORD),
              device.keys,
            );
            const report = yield* importJournals([...device.journals, cloud]);
            expect(report).toMatchObject({
              alreadyImported: [],
              keptBoth: ["24-03-2026"],
              newImages: 4,
              problems: [
                // The old app called the local note synced, but the row is another device's.
                {
                  _tag: "NoteNotRead",
                  date: "23-03-2026",
                  reason: "NoKey",
                  place: "cloud",
                  hasOtherCopy: true,
                },
                {
                  _tag: "NoteNotRead",
                  date: "25-03-2026",
                  reason: "NoKey",
                  place: "cloud",
                  hasOtherCopy: false,
                },
              ],
            });
            expect(yield* blocksOf(day("23-03-2026"))).toEqual(["<p>never uploaded</p>"]);
            expect([...((yield* blocksOf(day("24-03-2026"))) ?? [])].sort()).toEqual([
              "<p>only in the cloud</p>",
              "<p>only on this device</p>",
              "<p>the same everywhere</p>",
            ]);
            expect([...report.imported].sort()).toEqual([
              "01-03-2026",
              "02-03-2026",
              "04-03-2026",
              "05-03-2026",
              "10-03-2026",
              "20-03-2026",
              "21-03-2026",
              "23-03-2026",
              "24-03-2026",
            ]);
            expect([...report.deleted].sort()).toEqual(["03-03-2026", "11-03-2026", "22-03-2026"]);

            const entry = yield* read(day("10-03-2026"));
            expect(entry?.weather?.city).toBe("Köln");
            expect(entry?.blocks.slice(0, 4)).toEqual([
              "<div>loose &amp; <b>bold</b> text</div>",
              '<hr data-timestamp="2026-03-10T09:00:00.000Z" data-label="9:00 AM" contenteditable="false">',
              '<div data-section-type="run">+run</div>',
              "<div>5 km</div>",
            ]);
            const journal = yield* Journal;
            expect(yield* journal.removed(day("22-03-2026"))).toEqual([
              "<p>deleted in the cloud</p>",
            ]);

            // Every image that a note shows can be opened.
            const crypto = yield* JournalCrypto;
            const text = (yield* journal.notes).flatMap(({ blocks }) => blocks).join("");
            const ids = [...text.matchAll(/data-image-id="([^"]+)"/g)].map(([, id]) => id);
            expect(ids.sort()).toEqual([...puts].sort());
            for (const id of puts) {
              const envelope = (yield* service.get(id)) as Envelope;
              expect((yield* crypto.openBlob(id, envelope)).length).toBeGreaterThan(60);
            }
            expect(text).not.toMatch(/aaaaaaaa-0000|cccccccc-0000|dddddddd-0000/);
          }).pipe(Effect.provide(services));
        }),
      );
      expect(server.refused).toEqual([]);
    },
    IMPORT_TIMEOUT,
  );

  it("reports how far it is", () =>
    withJournal(
      Effect.gen(function* () {
        const seen: string[] = [];
        yield* importJournals([simple], ({ done, total }) =>
          Effect.sync(() => void seen.push(`${done}/${total}`)),
        );
        expect(seen).toEqual(["0/2", "1/2", "2/2"]);
      }),
    ));

  it("keeps what is already written on that day", () =>
    withJournal(
      Effect.gen(function* () {
        yield* write(FIRST, "<p>new</p>");
        const report = yield* importJournals([simple]);
        expect(report.problems).toEqual([]);
        expect([...((yield* blocksOf(FIRST)) ?? [])].sort()).toEqual([
          "<p>new</p>",
          "<p>one</p>",
          "<p>two</p>",
        ]);
      }),
    ));

  it("brings a note that is nothing but an image", () =>
    withJournal(
      Effect.gen(function* () {
        const old = oldJournal({
          notes: [oldNote(FIRST, '<div><img data-image-id="i"></div>')],
          images: [oldImage("i", Effect.succeed(Uint8Array.of(1)))],
        });
        expect(yield* importJournals([old])).toMatchObject({ imported: [FIRST], newImages: 1 });
        expect((yield* blocksOf(FIRST))?.[0]).toContain("data-image-type");
      }),
    ));

  it("skips notes without text", () =>
    withJournal(
      Effect.gen(function* () {
        const report = yield* importJournals([
          oldJournal({ notes: [oldNote(FIRST, "<p><br></p>")] }),
        ]);
        expect(report).toMatchObject({ imported: [], problems: [] });
        expect(yield* stored).toEqual([]);
      }),
    ));
});

describe("a second run", () => {
  const bytes = Effect.succeed(Uint8Array.of(1, 2, 3));
  const withImage = oldJournal({
    notes: [
      ...simple.notes,
      oldNote("03-03-2026", '<p>x<img data-image-id="i"></p>'),
      oldNote("04-03-2026", "<p>gone</p>", { isDeleted: true }),
    ],
    images: [oldImage("i", bytes)],
  });

  it("writes nothing at all", () => {
    const { puts, service } = memoryBlobs();
    return withJournal(
      Effect.gen(function* () {
        yield* importJournals([withImage]);
        const before = yield* stored;
        expect(puts).toHaveLength(1);
        const report = yield* importJournals([withImage]);
        expect(yield* stored).toEqual(before);
        expect(puts).toHaveLength(1);
        expect(report).toMatchObject({ imported: [], deleted: [], newImages: 0, problems: [] });
        expect(report.alreadyImported).toHaveLength(4);
      }),
      service,
    );
  });

  it("does not bring back text that was edited or deleted here since", () =>
    withJournal(
      Effect.gen(function* () {
        yield* importJournals([simple]);
        yield* write(FIRST, "<p>one, edited</p>");
        yield* write(SECOND);
        const before = yield* stored;
        const report = yield* importJournals([simple]);
        expect(yield* stored).toEqual(before);
        expect(yield* blocksOf(FIRST)).toEqual(["<p>one, edited</p>"]);
        expect(yield* blocksOf(SECOND)).toBeNull();
        expect(report).toMatchObject({ imported: [], problems: [] });
      }),
    ));

  it("does not delete a note again that was restored here", () =>
    withJournal(
      Effect.gen(function* () {
        const old = oldJournal({ notes: [oldNote(FIRST, "<p>gone</p>", { isDeleted: true })] });
        yield* importJournals([old]);
        yield* write(FIRST, "<p>gone</p>");
        yield* importJournals([old]);
        expect(yield* blocksOf(FIRST)).toEqual(["<p>gone</p>"]);
      }),
    ));

  it("does not delete a note because a later run finds only the device's deleted copy", () =>
    withJournal(
      Effect.gen(function* () {
        const deleted = oldJournal({ notes: [oldNote(FIRST, "<p>a</p>", { isDeleted: true })] });
        const live = oldJournal({ notes: [oldNote(FIRST, "<p>a</p>", { place: "cloud" })] });
        yield* importJournals([deleted, live]);
        yield* importJournals([deleted]);
        expect(yield* blocksOf(FIRST)).toEqual(["<p>a</p>"]);
      }),
    ));

  it("adds what was written in the old app in between, and loses nothing", () =>
    withJournal(
      Effect.gen(function* () {
        yield* importJournals([simple]);
        const later = oldNote(FIRST, "<p>one</p><p>two</p><p>later</p>", { updatedAt: 2 });
        const report = yield* importJournals([oldJournal({ notes: [later] })]);
        expect(report).toMatchObject({ imported: [FIRST], problems: [] });
        expect(yield* blocksOf(FIRST)).toEqual(["<p>one</p>", "<p>two</p>", "<p>later</p>"]);
      }),
    ));

  it("finishes a run that stopped halfway through a deleted note", () =>
    withJournal(
      Effect.gen(function* () {
        const journal = yield* Journal;
        const old = oldJournal({ notes: [oldNote(FIRST, "<p>gone</p>", { isDeleted: true })] });
        let writes = 0;
        const dying = Journal.of({
          ...journal,
          write: (...input) => (++writes === 2 ? Effect.die("closed") : journal.write(...input)),
        });
        yield* Effect.exit(Effect.provideService(importJournals([old]), Journal, dying));
        expect(yield* blocksOf(FIRST)).toEqual(["<p>gone</p>"]);
        expect((yield* importJournals([old])).deleted).toEqual([FIRST]);
        expect(yield* blocksOf(FIRST)).toBeNull();
        expect(yield* journal.removed(FIRST)).toEqual(["<p>gone</p>"]);
      }),
    ));

  it("brings an image that was unreadable the first time, without touching the note", () =>
    withJournal(
      Effect.gen(function* () {
        const offline = Effect.fail(new CannotRead({ reason: "Unreachable" }));
        const first = yield* importJournals([{ ...withImage, images: [oldImage("i", offline)] }]);
        expect(first.problems).toEqual([
          {
            _tag: "ImageNotRead",
            day: "03-03-2026",
            id: "i",
            name: "i.png",
            reason: "Unreachable",
            place: "device",
            hasOtherCopy: false,
          },
        ]);
        const before = yield* stored;
        expect(yield* importJournals([withImage])).toMatchObject({ newImages: 1, problems: [] });
        expect(yield* stored).toEqual(before);
      }),
    ));
});

describe("copies of one day", () => {
  const device = (content: string, updatedAt: number, isDeleted = false) =>
    oldJournal({ notes: [oldNote(FIRST, content, { updatedAt, isDeleted })] });
  const cloud = (content: string, updatedAt: number, isDeleted = false) =>
    oldJournal({ notes: [oldNote(FIRST, content, { updatedAt, isDeleted, place: "cloud" })] });
  /** What a first import of these gives, and what a second one changes. */
  const outcome = (...journals: OldJournal[]) =>
    withJournal(
      Effect.gen(function* () {
        const report = yield* importJournals(journals);
        const blocks = yield* blocksOf(FIRST);
        const before = yield* stored;
        yield* importJournals(journals);
        expect(yield* stored).toEqual(before);
        return {
          blocks: blocks && [...blocks].sort(),
          problems: report.problems,
          keptBoth: report.keptBoth,
        };
      }),
    );

  it.each([
    ["the device", 2, 1],
    ["the cloud", 1, 2],
    ["neither", 1, 1],
  ])("keeps both texts of device and cloud when %s is newer", async (_name, onDevice, inCloud) => {
    const copies = [
      device("<p>a</p><p>mine</p>", onDevice),
      cloud("<p>a</p><p>theirs</p>", inCloud),
    ];
    const expected = {
      blocks: ["<p>a</p>", "<p>mine</p>", "<p>theirs</p>"],
      problems: [],
      keptBoth: [FIRST],
    };
    expect(await outcome(...copies)).toEqual(expected);
    expect(await outcome(...copies.reverse())).toEqual(expected);
  });

  it.each([
    ["older", 1],
    ["newer", 3],
  ])(
    "keeps the order of the longer copy when the %s one has nothing of its own",
    (_name, updatedAt) =>
      withJournal(
        Effect.gen(function* () {
          const report = yield* importJournals([
            device("<p>b</p><p>a</p>", 2),
            cloud("<p>a</p>", updatedAt),
          ]);
          expect(yield* blocksOf(FIRST)).toEqual(["<p>b</p>", "<p>a</p>"]);
          expect(report).toMatchObject({ keptBoth: [], problems: [] });
        }),
      ),
  );

  it("uses the newest of several copies on the device, and lists what only an older one has", async () => {
    const copies = [device("<p>a</p><p>new</p>", 2), device("<p>a</p><p>old</p>", 1)];
    const expected = {
      blocks: ["<p>a</p>", "<p>new</p>"],
      problems: [
        {
          _tag: "UnusedText",
          day: FIRST,
          place: "device",
          isDeleted: false,
          blocks: ["<p>a</p>", "<p>old</p>"],
        },
      ],
      keptBoth: [],
    };
    expect(await outcome(...copies)).toEqual(expected);
    expect(await outcome(...copies.reverse())).toEqual(expected);
  });

  it("prefers a note over a deleted copy, and lists text that only the deleted one has", async () => {
    expect(await outcome(device("<p>a</p>", 2, true), cloud("<p>a</p>", 1))).toEqual({
      blocks: ["<p>a</p>"],
      problems: [],
      keptBoth: [],
    });
    expect(await outcome(device("<p>b</p>", 2, true), cloud("<p>a</p>", 1))).toEqual({
      blocks: ["<p>a</p>"],
      problems: [
        { _tag: "UnusedText", day: FIRST, place: "device", isDeleted: true, blocks: ["<p>b</p>"] },
      ],
      keptBoth: [],
    });
  });

  it.each<[string, string, string, string[]]>([
    ["a repeated paragraph", "<p>a</p><p>a</p>", "<p>a</p>", ["<p>a</p>", "<p>a</p>"]],
    [
      "the time of an entry",
      '<hr data-timestamp="2026-03-01T09:00:00.000Z"><p>a</p>',
      '<hr data-timestamp="2026-03-01T10:00:00.000Z"><p>a</p>',
      [
        '<hr data-timestamp="2026-03-01T09:00:00.000Z">',
        '<hr data-timestamp="2026-03-01T10:00:00.000Z">',
        "<p>a</p>",
        "<p>a</p>",
      ],
    ],
  ])("does not lose %s that only one copy has", async (_name, mine, theirs, blocks) => {
    for (const [one, other] of [
      [1, 2],
      [2, 1],
    ]) {
      const result = await outcome(device(mine, one), cloud(theirs, other));
      expect(result).toMatchObject({ blocks, problems: [] });
    }
  });

  it("says that both were kept when paragraphs are in another order", async () => {
    const result = await outcome(device("<p>a</p><p>b</p>", 1), cloud("<p>b</p><p>a</p>", 2));
    expect(result).toEqual({ blocks: ["<p>a</p>", "<p>b</p>"], problems: [], keptBoth: [FIRST] });
  });

  it("takes time rules of the same time for the same, whatever their label", async () => {
    const rule = (label: string) =>
      `<hr data-timestamp="2026-03-01T09:00:00.000Z" data-label="${label}">`;
    const mine = `${rule("9:00 AM")}<p>a</p>`;
    const same = await outcome(
      device(mine, 1),
      cloud(`${rule("09:00").replace(".000Z", "Z")}<p>a</p>`, 2),
    );
    expect(same).toMatchObject({ problems: [], keptBoth: [] });
    const other = await outcome(device(mine, 1), cloud(`${rule("09:00")}<p>b</p>`, 2));
    expect(other).toMatchObject({ problems: [], keptBoth: [FIRST] });
    expect(other.blocks).toHaveLength(3);
  });

  it("keeps both when they come from different journals", async () => {
    const { blocks, problems } = await outcome(device("<p>mine</p>", 2), {
      ...cloud("<p>theirs</p>", 1),
      id: "account",
    });
    expect({ blocks, problems }).toEqual({
      blocks: ["<p>mine</p>", "<p>theirs</p>"],
      problems: [],
    });
  });

  it("imports the readable copy and lists the other, whichever is newer", async () => {
    const lost = (place: "device" | "cloud") =>
      oldJournal({ unreadNotes: [{ date: FIRST, reason: "NoKey", place }] });
    const problem = { _tag: "NoteNotRead", date: FIRST, reason: "NoKey", hasOtherCopy: true };
    expect(await outcome(device("<p>a</p>", 1), lost("cloud"))).toMatchObject({
      blocks: ["<p>a</p>"],
      problems: [{ ...problem, place: "cloud" }],
    });
    expect(await outcome(lost("device"), cloud("<p>a</p>", 1))).toMatchObject({
      blocks: ["<p>a</p>"],
      problems: [{ ...problem, place: "device" }],
    });
  });

  it("lists a day that this device knows only by name, unless the cloud was read", async () => {
    const mention = oldJournal({
      unreadNotes: [{ date: FIRST, reason: "OnlyInCloud", place: "device" }],
    });
    expect((await outcome(mention)).problems).toMatchObject([
      { reason: "OnlyInCloud", hasOtherCopy: false },
    ]);
    expect((await outcome(mention, cloud("<p>a</p>", 1))).problems).toEqual([]);
    // An older copy on the device is not what the cloud has.
    expect((await outcome(mention, device("<p>a</p>", 1))).problems).toMatchObject([
      { hasOtherCopy: true },
    ]);
  });
});

describe("what goes wrong is listed, and the rest arrives", () => {
  it("a note that cannot be saved", () =>
    withJournal(
      Effect.gen(function* () {
        const journal = yield* Journal;
        const full = Journal.of({
          ...journal,
          write: (one, ...rest) =>
            one === FIRST ? Effect.fail(new StoreFull()) : journal.write(one, ...rest),
        });
        const report = yield* Effect.provideService(importJournals([simple]), Journal, full);
        expect(report.imported).toEqual([SECOND]);
        expect(report.problems).toMatchObject([
          { _tag: "NoteNotSaved", day: FIRST, error: { _tag: "StoreFull" } },
        ]);
      }),
    ));

  it.each<[string, (blocks: ReadonlyArray<string>) => ReadonlyArray<string>]>([
    ["is shorter", (blocks) => blocks.slice(1)],
    ["is in another order", (blocks) => [...blocks].reverse()],
    ["is longer", (blocks) => [...blocks, "<p>x</p>"]],
    ["is empty", () => []],
  ])("a note that %s when read back", (_name, spoil) =>
    withJournal(
      Effect.gen(function* () {
        const journal = yield* Journal;
        const forgetful = Journal.of({
          ...journal,
          read: (one) =>
            Effect.map(
              journal.read(one),
              (note) => note && { ...note, blocks: spoil(note.blocks) },
            ),
        });
        const old = oldJournal({ notes: [simple.notes[0]] });
        const report = yield* Effect.provideService(importJournals([old]), Journal, forgetful);
        expect(report).toMatchObject({
          imported: [],
          problems: [{ _tag: "NoteDiffers", day: FIRST }],
        });
      }),
    ),
  );

  const picture = (images: OldImage[]) =>
    oldJournal({ notes: [oldNote(FIRST, '<p>x<img data-image-id="i"></p>')], images });
  const good = Effect.succeed(Uint8Array.of(1, 2, 3));

  it("an image that cannot be saved, or differs when read back", async () => {
    const { service } = memoryBlobs();
    const full = BlobStore.of({ ...service, put: () => Effect.fail(new StoreFull()) });
    const lossy = BlobStore.of({ ...service, put: () => Effect.void });
    for (const [blobs, tag] of [
      [full, "ImageNotSaved"],
      [lossy, "ImageDiffers"],
    ] as const) {
      const report = await withJournal(importJournals([picture([oldImage("i", good)])]), blobs);
      expect(tags(report.problems)).toEqual([tag]);
      expect(report.imported).toEqual([FIRST]);
    }
  });

  it("an image that nobody has, or of which only an empty file is left", async () => {
    for (const images of [[], [oldImage("i", Effect.succeed(new Uint8Array()))]]) {
      const report = await withJournal(importJournals([picture(images)]));
      expect(report.problems).toMatchObject([{ _tag: "ImageNotRead", reason: "Missing" }]);
    }
  });

  it("uses another copy of an image if the first cannot be read, and lists the first", async () => {
    const bad = Effect.fail(new CannotRead({ reason: "Damaged" }));
    const inCloud = { ...oldImage("i", good), place: "cloud" as const };
    const report = await withJournal(importJournals([picture([oldImage("i", bad), inCloud])]));
    expect(report.newImages).toBe(1);
    expect(report.problems).toEqual([
      {
        _tag: "ImageNotRead",
        day: FIRST,
        id: "i",
        name: "i.png",
        reason: "Damaged",
        place: "device",
        hasOtherCopy: true,
      },
    ]);
  });

  it("is silent about an image that one place never had, if the other has it", async () => {
    const none = Effect.fail(new CannotRead({ reason: "Missing" }));
    const report = await withJournal(
      importJournals([picture([oldImage("i", none), oldImage("i", good)])]),
    );
    expect(report).toMatchObject({ newImages: 1, problems: [] });
  });

  it("an image that differs from the stored one of the same id, in every run", () =>
    withJournal(
      Effect.gen(function* () {
        yield* importJournals([picture([oldImage("i", good)])]);
        const other = picture([oldImage("i", Effect.succeed(Uint8Array.of(9)))]);
        for (let run = 0; run < 2; run++) {
          const report = yield* importJournals([other]);
          expect(report).toMatchObject({
            newImages: 0,
            problems: [{ _tag: "ImageDiffers", id: "i" }],
          });
        }
      }),
    ));

  it("every damaged image row without an id", async () => {
    const rows = [damagedImage("device", {}), damagedImage("cloud", {})];
    const report = await withJournal(importJournals([oldJournal({ images: rows })]));
    expect(tags(report.problems)).toEqual(["ImageNotUsed", "ImageNotUsed"]);
  });

  const weather = (city: string): Weather => ({
    icon: "☀️",
    temperatureHigh: 1,
    temperatureLow: 0,
    unit: "C",
    city,
  });

  /** Imports `simple`'s first note over "mine" while the journal spoils what it reads. */
  const spoiled = (spoil: (note: Note) => Note) =>
    withJournal(
      Effect.gen(function* () {
        const journal = yield* Journal;
        yield* journal.write(FIRST, { blocks: ["<p>mine</p>"], weather: weather("a") }, null);
        const spoiling = Journal.of({
          ...journal,
          read: (one) =>
            Effect.map(journal.read(one), (note) => {
              return note && note.blocks.length > 1 ? spoil(note) : note;
            }),
        });
        const old = oldJournal({ notes: [simple.notes[0]] });
        const report = yield* Effect.provideService(importJournals([old]), Journal, spoiling);
        return tags(report.problems);
      }),
    );

  it("a merge that loses text from either side, or changes the weather", async () => {
    const without = (lost: string) => (note: Note) => ({
      ...note,
      blocks: note.blocks.filter((block) => block !== lost),
    });
    expect(await spoiled((note) => note)).toEqual([]);
    expect(await spoiled(without("<p>one</p>"))).toEqual(["NoteDiffers"]);
    expect(await spoiled(without("<p>mine</p>"))).toEqual(["NoteDiffers"]);
    expect(await spoiled((note) => ({ ...note, weather: weather("b") }))).toEqual(["NoteDiffers"]);
    expect(await spoiled((note) => ({ ...note, weather: null }))).toEqual(["NoteDiffers"]);
  });

  it("a deleted note that cannot be restored afterwards, or is still there", () =>
    withJournal(
      Effect.gen(function* () {
        const journal = yield* Journal;
        const old = (date: string) =>
          oldJournal({ notes: [oldNote(date, "<p>gone</p>", { isDeleted: true })] });
        const forgetful = Journal.of({ ...journal, removed: () => Effect.succeed(null) });
        const first = yield* Effect.provideService(
          importJournals([old(FIRST)]),
          Journal,
          forgetful,
        );
        expect(first).toMatchObject({
          deleted: [],
          problems: [{ _tag: "NoteDiffers", day: FIRST }],
        });
        const stubborn = Journal.of({
          ...journal,
          write: (one, change, basedOn) => journal.write(one, change.blocks ? {} : change, basedOn),
        });
        const second = yield* Effect.provideService(
          importJournals([old(SECOND)]),
          Journal,
          stubborn,
        );
        expect(second).toMatchObject({
          deleted: [],
          problems: [{ _tag: "NoteDiffers", day: SECOND }],
        });
      }),
    ));

  it("the text of a deleted note, if the day has other text here or had some", () =>
    withJournal(
      Effect.gen(function* () {
        yield* write(FIRST, "<p>mine</p>");
        yield* write(SECOND, "<p>mine</p>");
        yield* write(SECOND);
        const before = yield* stored;
        const old = (date: string) => oldNote(date, "<p>gone</p>", { isDeleted: true });
        const report = yield* importJournals([oldJournal({ notes: [old(FIRST), old(SECOND)] })]);
        expect(yield* stored).toEqual(before);
        expect(report).toMatchObject({ deleted: [], alreadyImported: [] });
        const problem = {
          _tag: "UnusedText",
          place: "device",
          isDeleted: true,
          blocks: ["<p>gone</p>"],
        };
        expect(report.problems).toEqual([
          { ...problem, day: FIRST },
          { ...problem, day: SECOND },
        ]);
      }),
    ));

  it("weather that gives way to the weather already there", () =>
    withJournal(
      Effect.gen(function* () {
        const journal = yield* Journal;
        yield* journal.write(FIRST, { blocks: ["<p>mine</p>"], weather: weather("a") }, null);
        const old = oldNote(FIRST, "<p>old</p>", { weather: weather("z") });
        const report = yield* importJournals([oldJournal({ notes: [old] })]);
        expect((yield* read(FIRST))?.weather?.city).toBe("a");
        expect(report.problems).toEqual([
          { _tag: "UnusedWeather", day: FIRST, place: "device", weather: weather("z") },
        ]);
      }),
    ));

  it("an image that no note shows, once, and not if it was deleted", async () => {
    const shown = picture([oldImage("i", good), oldImage("lost", good)]);
    const inCloud = { ...oldImage("gone", good), isDeleted: true };
    const report = await withJournal(
      importJournals([shown, oldJournal({ images: [oldImage("lost", good), inCloud] })]),
    );
    expect(report).toMatchObject({ imported: [FIRST], newImages: 1 });
    expect(report.problems).toEqual([
      { _tag: "ImageNotUsed", date: FIRST, id: "lost", name: "lost.png" },
    ]);
  });

  it("a database that could not be opened", async () => {
    const report = await withJournal(
      importJournals([oldJournal({ unreadDatabases: ["dailynote-3"] })]),
    );
    expect(report.problems).toEqual([{ _tag: "DatabaseNotRead", name: "dailynote-3" }]);
  });
});

it("gives one copy of everything when two devices import the same account and then sync", () =>
  runTest(
    Effect.gen(function* () {
      const server = yield* makeMemoryServer;
      const old = oldJournal({
        notes: [oldNote(FIRST, '<p>text</p><p><img data-image-id="i"></p>')],
        images: [oldImage("i", Effect.succeed(Uint8Array.of(1)))],
      });
      const devices = [yield* Layer.build(newJournal()), yield* Layer.build(newJournal())];
      for (const device of devices) yield* Effect.provide(importJournals([old]), device);
      for (let round = 0; round < 3; round++) {
        for (const device of devices) {
          yield* syncOnce(Context.get(device, RecordStore), server.remote, JournalId.make("j"));
          yield* Context.get(device, Journal).absorb;
        }
      }
      for (const device of devices) {
        const blocks = yield* Effect.provide(blocksOf(FIRST), device);
        expect(blocks).toHaveLength(2);
        expect(yield* Context.get(device, RecordStore).listPending).toEqual([]);
      }
    }),
  ));
