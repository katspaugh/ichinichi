import { Array, Effect, Result, Schema } from "effect";
import { BlobId, BlobStore, JournalCrypto } from "@ichinichi/contracts";
import { includes, isBlank, Weather, type Day, type Note } from "@ichinichi/core";
import { Journal } from "@ichinichi/journal";
import { sha256 } from "./hash";
import { imageIds, withImages, type NewImage } from "./html";
import type { OldImage, OldJournal, OldNote, Place, Problem, Unreadable } from "./oldJournal";

export interface Report {
  /** Days that this run added, or added text to. */
  readonly imported: ReadonlyArray<Day>;
  /** Days that an earlier run had brought over. They may have been edited since. */
  readonly alreadyImported: ReadonlyArray<Day>;
  /** Days with two different texts, mostly from device and cloud. Both were kept. */
  readonly keptBoth: ReadonlyArray<Day>;
  /** Notes deleted in the old app. They stay deleted here and can be restored. */
  readonly deleted: ReadonlyArray<Day>;
  /** Images added by this run and read back. */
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
function identity(block: string): string {
  const time = Date.parse(/^<hr\b[^>]*\bdata-timestamp="([^"]*)"/i.exec(block)?.[1] ?? "");
  return Number.isNaN(time) ? block : `time ${time}`;
}

/** Without empty lines. Rules stay, because they say when something was written. */
const contentOf = (blocks: ReadonlyArray<string>) =>
  blocks.filter((block) => /^<hr\b/i.test(block) || !isBlank([block])).map(identity);

/** Whether `whole` has everything that `part` has, in the same order. */
function isPartOf(part: ReadonlyArray<string>, whole: ReadonlyArray<string>): boolean {
  const blocks = contentOf(whole);
  let at = 0;
  return contentOf(part).every((block) => (at = blocks.indexOf(block, at) + 1) > 0);
}

/** As above, but in any order, as after a merge. */
function isAmong(part: ReadonlyArray<string>, whole: ReadonlyArray<string>): boolean {
  const left = contentOf(whole);
  return contentOf(part).every((block) => {
    const at = left.indexOf(block);
    return at >= 0 && left.splice(at, 1).length > 0;
  });
}

const sameWeather = Schema.toEquivalence(Schema.NullOr(Weather));

const isCovered = (note: OldNote, other: OldNote) =>
  isPartOf(note.blocks, other.blocks) && (!note.weather || other.weather !== null);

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
      if (used.includes(note)) continue;
      const { day, place, isDeleted, blocks, weather } = note;
      if (!used.some((other) => isPartOf(blocks, other.blocks))) {
        problems.push({ _tag: "UnusedText", day, place, isDeleted, blocks });
      }
      if (weather && !isDeleted && !used.some((other) => sameWeather(weather, other.weather))) {
        problems.push({ _tag: "UnusedWeather", day, place, weather });
      }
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
  for (const { date, id, name, isDeleted } of images) {
    if (isDeleted || shown.has(id)) continue;
    problems.push({ _tag: "ImageNotUsed", date, id, name });
    // Once is enough for several copies, but rows without an id are not copies.
    if (id !== "?") shown.add(id);
  }
  return { chosen, problems };
}

const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((byte, index) => byte === b[index]);

const sameBlocks = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
  a.length === b.length && a.every((block, index) => block === b[index]);

/** Whether `stored` is what comes of adding `old` to `before`. */
function arrived(old: Note, before: Note | null, stored: Note | null): boolean {
  if (!stored || !sameWeather(stored.weather, before?.weather ?? old.weather)) return false;
  if (!before) return sameBlocks(old.blocks, stored.blocks);
  return [old, before].every(({ blocks }) => isAmong(blocks, stored.blocks));
}

/** Only ever written once: by the import, on a day that had no note. */
const isUntouched = ({ version }: Note) =>
  Object.values(version).reduce((sum, count) => sum + count, 0) === 2;

type Days = "imported" | "alreadyImported" | "deleted";
const outcome = (days: Days | null, ...problems: Problem[]) => ({ days, problems });

const make = Effect.gen(function* () {
  const journal = yield* Journal;
  const sealer = yield* JournalCrypto;
  const blobs = yield* BlobStore;

  /** The first copy of an image that can be read, and what is wrong with those before it. */
  const readFirst = Effect.fnUntraced(function* (copies: ReadonlyArray<OldImage>) {
    const failures: Array<{ readonly reason: Unreadable; readonly place: Place }> = [];
    for (const { bytes, place } of copies) {
      const read = yield* Effect.result(bytes);
      // The old app stored an empty file when it had lost the image itself.
      if (Result.isSuccess(read) && read.success.length > 0) {
        return { bytes: read.success, failures };
      }
      // The old app did not keep every image in both places. That is no failure.
      if (Result.isFailure(read) && read.failure.reason !== "Missing") {
        failures.push({ reason: read.failure.reason, place });
      }
    }
    return { bytes: null, failures };
  });

  const importImage = Effect.fnUntraced(function* (
    { day, place }: OldNote,
    id: string,
    copies: ReadonlyArray<OldImage>,
  ) {
    // The same on every device and in every run, and it tells the server nothing.
    const blobId = BlobId.make(yield* sealer.recordIdFor(`old-image:${id}`));
    const details = copies.find(({ type }) => type) ?? null;
    const image: NewImage = { id: blobId, details };
    const about = { day, id, name: details?.name ?? "" };
    const done = (isNew: boolean, ...problems: Problem[]) => ({ image, isNew, problems });

    const store = Effect.gen(function* () {
      const open = Effect.flatMap(blobs.get(blobId), (envelope) =>
        envelope
          ? Effect.orElseSucceed(sealer.openBlob(blobId, envelope), () => "Damaged" as const)
          : Effect.succeed(null),
      );
      const before = yield* open;
      const { bytes, failures } = yield* readFirst(copies);
      const hasOtherCopy = bytes !== null || before !== null;
      if (!hasOtherCopy && failures.length === 0) failures.push({ reason: "Missing", place });
      const problems = failures.map(
        (failure): Problem => ({ _tag: "ImageNotRead", ...about, ...failure, hasOtherCopy }),
      );

      if (bytes && !before) {
        yield* blobs.put(blobId, yield* sealer.sealBlob(blobId, bytes), false);
      }
      const after = before ?? (yield* open);
      const isWrong = after === "Damaged" || (bytes && !(after && sameBytes(after, bytes)));
      if (isWrong) problems.push({ _tag: "ImageDiffers", ...about });
      return done(!before && !isWrong && bytes !== null, ...problems);
    });
    return yield* Effect.catch(store, (error) =>
      Effect.succeed(done(false, { _tag: "ImageNotSaved", ...about, error })),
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

  const importDeleted = Effect.fnUntraced(function* (old: Note, { place }: OldNote) {
    const { day, blocks, version } = old;
    const current = yield* journal.read(day);
    const isImported = current !== null && includes(current.version, version);
    // Interrupted between the two writes below in an earlier run.
    const isHalfDone = isImported && isUntouched(current);
    if (!isHalfDone) {
      const text = current?.blocks ?? (yield* journal.removed(day));
      if (isImported || (text && isPartOf(blocks, text))) return outcome("alreadyImported");
      // It would show up among other text, or replace what can be restored now.
      if (text) return outcome(null, { _tag: "UnusedText", day, place, isDeleted: true, blocks });
    }
    const written = isHalfDone ? current : yield* journal.write(day, {}, old);
    yield* journal.write(day, { blocks: [] }, written);
    const isRestorable = sameBlocks((yield* journal.removed(day)) ?? [], blocks);
    return isRestorable && (yield* journal.read(day)) === null
      ? outcome("deleted")
      : outcome(null, { _tag: "NoteDiffers", day });
  });

  const importNote = Effect.fnUntraced(function* (old: Note, { place }: OldNote) {
    const { day, weather, version } = old;
    const before = yield* journal.read(day);
    if (before && includes(before.version, version)) return outcome("alreadyImported");
    const kept = before?.weather;
    const written = yield* journal.write(day, kept ? { weather: kept } : {}, old);
    if (isBlank(written.blocks) && (yield* journal.removed(day))) {
      // Imported earlier and deleted here since.
      return outcome("alreadyImported");
    }
    if (!arrived(old, before, yield* journal.read(day))) {
      return outcome(null, { _tag: "NoteDiffers", day });
    }
    return kept && weather && !sameWeather(kept, weather)
      ? outcome("imported", { _tag: "UnusedWeather", day, place, weather })
      : outcome("imported");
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
        note,
        id,
        images.filter((image) => image.id === id),
      );
      found.set(id, result.image);
      if (result.isNew) newImages++;
      problems.push(...result.problems);
    }
    const old: Note = {
      day,
      version: yield* asWriter(note),
      blocks: withImages(note.blocks, found),
      weather,
      updatedAt: new Date(updatedAt).toISOString(),
    };
    const result = yield* (note.isDeleted ? importDeleted(old, note) : importNote(old, note)).pipe(
      Effect.catch((error) => Effect.succeed(outcome(null, { _tag: "NoteNotSaved", day, error }))),
    );
    if (result.days) days[result.days].add(day);
    problems.push(...result.problems);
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
