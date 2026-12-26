import { Array, Effect, Result, Schema } from "effect";
import { BlobId, BlobStore, JournalCrypto } from "@ichinichi/contracts";
import { includes, isBlank, Weather, type Day, type Note } from "@ichinichi/core";
import { Journal } from "@ichinichi/journal";
import { sha256 } from "./hash";
import { imageIds, withImages, type NewImage } from "./html";
import type { OldImage, OldJournal, OldNote, Problem, Unreadable } from "./oldJournal";

export interface Report {
  /** Days that this run added, or added text to. */
  readonly imported: ReadonlyArray<Day>;
  /** Days that an earlier run had brought over. They may have been edited since. */
  readonly alreadyImported: ReadonlyArray<Day>;
  /** Days with two different texts, mostly from device and cloud. Both were kept. */
  readonly keptBoth: ReadonlyArray<Day>;
  /** Notes deleted in the old app. They stay deleted here and can be restored. */
  readonly deleted: ReadonlyArray<Day>;
  readonly newImages: number;
  /** Empty if everything arrived. */
  readonly problems: ReadonlyArray<Problem>;
}

export interface Progress {
  readonly done: number;
  readonly total: number;
}

interface Chosen {
  readonly note: OldNote;
  readonly images: ReadonlyArray<OldImage>;
}

/** The newest copy. Of two equally old ones, the one that is not deleted. */
const newestOf = (copies: ReadonlyArray<OldNote>): OldNote =>
  copies.reduce((best, note) =>
    note.updatedAt > best.updatedAt ||
    (note.updatedAt === best.updatedAt && best.isDeleted && !note.isDeleted)
      ? note
      : best,
  );

/**
 * What makes a block the same as another. Time rules are the same if their time is,
 * even if their label is not: a merge keeps only one of them.
 */
const identity = (block: string) =>
  /^<hr\b[^>]*\bdata-timestamp="([^"]*)"/i.exec(block)?.[1] ?? block;

/** Whether `others` have everything that `note` has. */
const isCovered = (note: OldNote, ...others: ReadonlyArray<OldNote>) => {
  const known = new Set(others.flatMap(({ blocks }) => blocks.map(identity)));
  return (
    note.blocks.every((block) => isBlank([block]) || known.has(identity(block))) &&
    (!note.weather || others.some(({ weather }) => weather))
  );
};

/**
 * Which copies of one day to bring over. The device may keep outdated copies from
 * its earlier storage, so only its newest one counts. But the device and the cloud
 * both count, whatever their times say: the old app could mark a note as synced
 * that it had never uploaded. A deleted copy counts only if no other is left.
 */
function pick(copies: ReadonlyArray<OldNote>): OldNote[] {
  const current = Object.values(Array.groupBy(copies, ({ place }) => place)).map(newestOf);
  const live = current.filter(({ isDeleted }) => !isDeleted);
  if (live.length === 0) return [newestOf(current)];
  const newest = newestOf(live);
  const other = live.find((note) => note !== newest);
  if (!other || isCovered(other, newest)) return [newest];
  return isCovered(newest, other) ? [other] : [newest, other];
}

function choose(places: ReadonlyArray<OldJournal>) {
  const problems: Problem[] = places.flatMap(({ unreadDatabases }) =>
    unreadDatabases.map((name) => ({ _tag: "DatabaseNotRead" as const, name })),
  );
  const copies = Array.groupBy(
    places.flatMap(({ notes }) => notes),
    ({ day }) => day,
  );
  const images = places.flatMap((place) => place.images);
  const chosen: Chosen[] = [];
  for (const notes of Object.values(copies)) {
    const used = pick(notes);
    chosen.push(...used.map((note) => ({ note, images })));
    for (const note of notes) {
      const { day, place, isDeleted, blocks } = note;
      if (used.includes(note) || isCovered({ ...note, weather: null }, ...used)) continue;
      problems.push({ _tag: "UnusedText", day, place, isDeleted, blocks });
    }
  }

  const unread = places.flatMap(({ unreadNotes }) => unreadNotes);
  const inCloud = new Set([
    ...places.flatMap(({ notes }) =>
      notes.flatMap(({ day, place }) => (place === "cloud" ? [day] : [])),
    ),
    ...unread.flatMap(({ date, place }) => (place === "cloud" ? [date] : [])),
  ]);
  for (const { date, reason, place } of unread) {
    // The note itself was found in the cloud, or is listed as unreadable there.
    if (reason === "OnlyInCloud" && inCloud.has(date)) continue;
    problems.push({
      _tag: "NoteNotRead",
      date,
      reason,
      place,
      hasOtherCopy: Object.hasOwn(copies, date),
    });
  }

  // Deleted in one place only means that nobody knows. So it is listed.
  const shown = new Set(chosen.flatMap(({ note }) => imageIds(note.blocks)));
  const unused = images.filter(({ id, isDeleted }) => !isDeleted && !shown.has(id));
  for (const { date, id, name } of new Map(unused.map((image) => [image.id, image])).values()) {
    problems.push({ _tag: "ImageNotUsed", date, id, name });
  }
  return { chosen, problems };
}

const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((byte, index) => byte === b[index]);

const sameWeather = Schema.toEquivalence(Schema.NullOr(Weather));

/** Whether everything in `old` is in `stored`, which `isMerged` with other text or not. */
function arrived(old: Note, stored: Note | null, isMerged: boolean): boolean {
  if (!stored) return false;
  if (isMerged) {
    const known = new Set(stored.blocks.map(identity));
    return (
      old.blocks.every((block) => isBlank([block]) || known.has(identity(block))) &&
      (!old.weather || stored.weather !== null)
    );
  }
  return (
    old.blocks.length === stored.blocks.length &&
    old.blocks.every((block, index) => block === stored.blocks[index]) &&
    sameWeather(old.weather, stored.weather)
  );
}

/** Only ever written once: by the import, on a day that had no note. */
const isUntouched = ({ version }: Note) =>
  Object.values(version).reduce((sum, count) => sum + count, 0) === 2;

const make = Effect.gen(function* () {
  const journal = yield* Journal;
  const sealer = yield* JournalCrypto;
  const blobs = yield* BlobStore;

  /** The first copy of an image that can be read, or why there is none. */
  const readFirst = Effect.fnUntraced(function* (copies: ReadonlyArray<OldImage>) {
    let reason: Unreadable = "Missing";
    for (const { bytes } of copies) {
      const read = yield* Effect.result(bytes);
      // The old app stored an empty file when it had lost the image itself.
      if (Result.isSuccess(read) && read.success.length > 0) return Result.succeed(read.success);
      if (Result.isFailure(read) && read.failure.reason !== "Missing") reason = read.failure.reason;
    }
    return Result.fail(reason);
  });

  const importImage = Effect.fnUntraced(function* (
    day: Day,
    id: string,
    copies: ReadonlyArray<OldImage>,
  ) {
    // The same on every device and in every run, and it tells the server nothing.
    const blobId = BlobId.make(yield* sealer.recordIdFor(`old-image:${id}`));
    const details = copies.find(({ type }) => type) ?? null;
    const image: NewImage = { id: blobId, details };
    const about = { day, id, name: details?.name ?? "" };
    const done = (problem: Problem | null, isNew = false) => ({ image, isNew, problem });

    const store = Effect.gen(function* () {
      const open = Effect.flatMap(blobs.get(blobId), (envelope) =>
        envelope
          ? Effect.orElseSucceed(sealer.openBlob(blobId, envelope), () => "Damaged" as const)
          : Effect.succeed(null),
      );
      const stored = yield* open;
      if (stored === "Damaged") return done({ _tag: "ImageDiffers", ...about });
      if (stored) return done(null);

      const bytes = yield* readFirst(copies);
      if (Result.isFailure(bytes)) {
        return done({ _tag: "ImageNotRead", ...about, reason: bytes.failure });
      }
      yield* blobs.put(blobId, yield* sealer.sealBlob(blobId, bytes.success), false);
      const back = yield* open;
      const isSame = back instanceof Uint8Array && sameBytes(back, bytes.success);
      return isSame ? done(null, true) : done({ _tag: "ImageDiffers", ...about }, true);
    });
    return yield* Effect.catch(store, (error) =>
      Effect.succeed(done({ _tag: "ImageNotSaved", ...about, error })),
    );
  });

  /**
   * The old app takes part as a writer of its own, named after what it wrote. The
   * journal then sees by itself, on any device and after any edit, that it has this
   * text already.
   */
  // `isDeleted` is part of the name, or a copied note would look like a deletion that
  // was interrupted halfway, once only the deleted copy is found.
  const asWriter = Effect.fnUntraced(function* ({ blocks, weather, isDeleted }: OldNote) {
    const content = new TextEncoder().encode(JSON.stringify([blocks, weather, isDeleted]));
    return { [`old-app:${yield* sha256(content)}`]: 1 };
  });

  const importDeleted = Effect.fnUntraced(function* (old: Note) {
    const current = yield* journal.read(old.day);
    // Interrupted between the two writes below in an earlier run.
    const isHalfDone =
      current !== null && includes(current.version, old.version) && isUntouched(current);
    if (!isHalfDone) {
      if (current || (yield* journal.removed(old.day))) return "alreadyImported" as const;
    }
    const written = isHalfDone ? current : yield* journal.write(old.day, {}, old);
    yield* journal.write(old.day, { blocks: [] }, written);
    return "deleted" as const;
  });

  const importNote = Effect.fnUntraced(function* (old: Note) {
    const before = yield* journal.read(old.day);
    if (before && includes(before.version, old.version)) return "alreadyImported" as const;
    const written = yield* journal.write(old.day, {}, old);
    // Imported earlier and deleted here since.
    if (isBlank(written.blocks)) return "alreadyImported" as const;
    return arrived(old, yield* journal.read(old.day), before !== null)
      ? ("imported" as const)
      : ("differs" as const);
  });

  return { importImage, asWriter, importDeleted, importNote };
});

/**
 * Copies old journals into the open one and reads everything back. Text already
 * there stays. Nothing can fail as a whole: what did not arrive is in the report.
 * Running it again adds only what is missing.
 */
export const importJournals = Effect.fn("importJournals")(function* (
  journals: ReadonlyArray<OldJournal>,
  onProgress: (progress: Progress) => Effect.Effect<void> = () => Effect.void,
) {
  const { importImage, asWriter, importDeleted, importNote } = yield* make;
  const selections = Object.values(Array.groupBy(journals, ({ id }) => id)).map(choose);
  const chosen = selections
    .flatMap((one) => one.chosen)
    .filter(({ note }) => !isBlank(note.blocks));
  const problems = selections.flatMap((one) => one.problems);
  const days = {
    imported: new Set<Day>(),
    alreadyImported: new Set<Day>(),
    deleted: new Set<Day>(),
  };
  const keptBoth = Object.values(Array.groupBy(chosen, ({ note }) => note.day))
    .filter((copies) => copies.length > 1)
    .map(([{ note }]) => note.day);
  let newImages = 0;

  for (const [index, { note, images }] of chosen.entries()) {
    yield* onProgress({ done: index, total: chosen.length });
    const { day, weather, updatedAt } = note;
    const found = new Map<string, NewImage>();
    // First, so that a note never shows an image that is not there yet.
    for (const id of imageIds(note.blocks)) {
      const result = yield* importImage(
        day,
        id,
        images.filter((image) => image.id === id),
      );
      found.set(id, result.image);
      if (result.isNew) newImages++;
      if (result.problem) problems.push(result.problem);
    }
    const old: Note = {
      day,
      version: yield* asWriter(note),
      blocks: withImages(note.blocks, found),
      weather,
      updatedAt: new Date(updatedAt).toISOString(),
    };
    const outcome = yield* (note.isDeleted ? importDeleted(old) : importNote(old)).pipe(
      Effect.catch((error) => {
        problems.push({ _tag: "NoteNotSaved", day, error });
        return Effect.succeed(null);
      }),
    );
    if (outcome === "differs") problems.push({ _tag: "NoteDiffers", day });
    else if (outcome) days[outcome].add(day);
  }
  yield* onProgress({ done: chosen.length, total: chosen.length });
  const report: Report = {
    imported: [...days.imported],
    alreadyImported: [...days.alreadyImported].filter((day) => !days.imported.has(day)),
    keptBoth,
    deleted: [...days.deleted],
    newImages,
    problems,
  };
  return report;
});
