import {
  isBlobId,
  sameEnvelope,
  type BlobId,
  type JournalId,
  type LocalRecord,
  type OpenError,
  type StoreDamaged,
  type StoreError,
} from "@ichinichi/contracts";
import { decodeNote, includes, isBlank, type MalformedNote, type NewerFormat, type Note } from "@ichinichi/core";
import type { Journal, JournalError } from "@ichinichi/journal";
import { Effect, type Scope } from "effect";
import { restoreLastWords } from "../editor";
import { carryHabits } from "../habits";
import { DeviceJournals, notesOf, type OpenJournal } from "./journals";
import {
  claim,
  DeviceRegistry,
  infoOf,
  withInfo,
  type Account,
  type JournalInfo,
  type OwnedByOther,
} from "./registry";

type Notes = Journal["Service"];
type Copied = JournalInfo["copied"];

export interface CopyResult {
  readonly copied: Copied;
  /** Records and images that could not be read. They stay where they are. */
  readonly left: ReadonlyArray<string>;
}

type Unreadable = OpenError | MalformedNote | NewerFormat;

/** The storage itself fails, so going on makes no sense. */
type StoreFailure = Exclude<StoreError, StoreDamaged>;
const isStoreFailure = (error: JournalError): error is StoreFailure =>
  ["StoreUnavailable", "StoreFull", "StoreOutdated", "StoreBlocked"].includes(error._tag);

const openNote = (
  journal: OpenJournal,
  { recordId, local }: LocalRecord,
): Effect.Effect<Note | null, Unreadable> =>
  local ? Effect.flatMap(journal.crypto.open(recordId, local), decodeNote) : Effect.succeed(null);

/** Images named in the text, as the editor writes them. No image has any other id. */
const imageIds = (blocks: ReadonlyArray<string>) =>
  blocks.flatMap((block) =>
    [...block.matchAll(/<img\b[^>]*\bdata-image-id="([^"]+)"/gi)]
      .map(([, id]) => id)
      .filter(isBlobId),
  );

/**
 * Seals the image again for the other journal. The id stays, because notes name it.
 * False if it is not here or cannot be read.
 */
const copyBlob = Effect.fnUntraced(function* (from: OpenJournal, to: OpenJournal, id: BlobId) {
  if (yield* to.blobs.get(id)) return true;
  const envelope = yield* from.blobs.get(id);
  if (!envelope) return false;
  const bytes = yield* Effect.option(from.crypto.openBlob(id, envelope));
  if (bytes._tag === "None") return false;
  yield* to.blobs.put(id, yield* to.crypto.sealBlob(id, bytes.value), false);
  return true;
}, Effect.catchTag("StoreDamaged", () => Effect.succeed(false)));

const copyNote = Effect.fnUntraced(function* (note: Note, notes: Notes) {
  if (!isBlank(note.blocks)) {
    // Based on itself: the note there then remembers this version. Copying it again
    // changes nothing, even if the text has been edited or deleted there meanwhile.
    return yield* notes.write(note.day, { blocks: note.blocks, weather: note.weather }, note);
  }
  // A deleted note. Its text can still be restored, so it moves as well, unless the
  // other journal has something of its own for that day.
  const text = note.removed;
  if (!text) return;
  const there = yield* notes.read(note.day);
  // The app was stopped between the two writes below.
  const isHalfDone =
    there !== null &&
    includes(there.version, note.version) &&
    JSON.stringify(there.blocks) === JSON.stringify(text);
  if (!isHalfDone && (there || (yield* notes.removed(note.day)))) return;
  const written =
    there ??
    (yield* notes.write(note.day, { blocks: text, weather: note.weather }, { ...note, blocks: text }));
  yield* notes.write(note.day, { blocks: [] }, written);
});

/**
 * Copies what is new in one journal into another. It only reads `from`. It may stop
 * at any step and run again: whatever is there already is recognised.
 */
export const copyJournal = Effect.fn("copyJournal")(function* (
  from: OpenJournal,
  to: OpenJournal,
  notes: Notes,
  before: Copied,
): Effect.fn.Return<CopyResult, StoreError> {
  const copied: Record<string, number> = { ...before };
  const left = new Set<string>(yield* from.records.damaged);
  // First, so that no note there ever names an image that is missing.
  for (const id of yield* from.blobs.listPending) {
    if (!(yield* copyBlob(from, to, id))) left.add(id);
  }
  for (const record of yield* from.records.list) {
    const { recordId, revision } = record;
    if (copied[recordId] === revision) continue;
    const isCopied = yield* Effect.gen(function* () {
      const note = yield* openNote(from, record);
      if (!note) return true;
      let isWhole = true;
      for (const id of imageIds(note.blocks)) {
        if (yield* copyBlob(from, to, id)) continue;
        left.add(id);
        isWhole = false;
      }
      yield* copyNote(note, notes);
      return isWhole;
    }).pipe(
      // Something is wrong with this note alone. The others can still be copied.
      Effect.catch((error) => {
        if (isStoreFailure(error)) return Effect.fail(error);
        left.add(recordId);
        return Effect.succeed(false);
      }),
    );
    if (isCopied) copied[recordId] = revision;
  }
  return { copied, left: [...left] };
});

/** Notes that the server does not have yet, as far as this device knows. */
export const countUnsynced = Effect.fnUntraced(function* ({ records, blobs }: OpenJournal) {
  const behind = (yield* records.list).filter(
    ({ local, base }) => local && !sameEnvelope(local, base?.envelope ?? null),
  );
  const damaged = yield* records.damaged;
  const images = yield* blobs.listPending;
  // An image always belongs to a note. It counts only when its note is there already.
  return Math.max(behind.length + damaged.length, images.length > 0 ? 1 : 0);
});

/** Notes with text, and deleted ones that can still be restored. */
const countNotes = Effect.fnUntraced(function* (journal: OpenJournal) {
  let notes = (yield* journal.records.damaged).length;
  let deleted = 0;
  for (const record of yield* journal.records.list) {
    const note = yield* Effect.option(openNote(journal, record));
    // One that cannot be read counts: nobody can say that it is empty.
    if (note._tag === "None" || (note.value && !isBlank(note.value.blocks))) notes++;
    else if (note.value?.removed) deleted++;
  }
  return { notes, deleted };
});

/** What has to happen to the journal on screen before another one takes its place. */
export type Relation =
  | { readonly _tag: "Same" }
  /** Nothing is written in it. */
  | { readonly _tag: "Empty" }
  /** An older journal of the same account. */
  | { readonly _tag: "Older" }
  /** Notes that belong to no account yet. The user has to agree before they join one. */
  | { readonly _tag: "Local"; readonly notes: number; readonly deleted: number }
  /** The journal of someone else. It is put aside, never joined. */
  | { readonly _tag: "Foreign"; readonly email: string; readonly unsynced: number };

export const relate = Effect.fn("relate")(function* (
  active: OpenJournal,
  target: JournalId,
  account: Account,
): Effect.fn.Return<Relation, StoreError, DeviceRegistry> {
  if (active.id === target) return { _tag: "Same" };
  const owner = infoOf(yield* (yield* DeviceRegistry).read, active.id).account;
  if (owner && owner.id !== account.id) {
    return { _tag: "Foreign", email: owner.email, unsynced: yield* countUnsynced(active) };
  }
  if (owner) return { _tag: "Older" };
  const count = yield* countNotes(active);
  return count.notes + count.deleted > 0 ? { _tag: "Local", ...count } : { _tag: "Empty" };
});

/**
 * Shows `target`, the journal of `account`, from the next start on. With `join`, the
 * notes on screen come along, and so do the pinned habits. From then on they belong to
 * that account as well.
 */
export const moveTo = Effect.fn("moveTo")(function* (
  active: OpenJournal,
  target: OpenJournal,
  account: Account,
  join: boolean,
): Effect.fn.Return<void, StoreError | OwnedByOther, DeviceRegistry | Scope.Scope> {
  const registry = yield* DeviceRegistry;
  yield* claim(target.id, account);
  if (!join) {
    yield* registry.change((now) => ({ ...now, active: target.id }));
    return;
  }
  yield* claim(active.id, account);
  const { copied } = yield* copyJournal(active, target, yield* notesOf(target), {});
  yield* carryHabits(active.crypto, target.crypto);
  // Only now does anything change for the user. Until here both are as they were.
  yield* registry.change((now) => {
    // What had joined the old one follows it.
    const journals = now.journals.map((journal) =>
      journal.joinedTo === active.id ? { ...journal, joinedTo: target.id } : journal,
    );
    const moved = withInfo({ active: target.id, journals }, active.id, {
      joinedTo: target.id,
      copied,
    });
    return withInfo(moved, target.id, { joinedTo: null });
  });
});

/**
 * Brings over what other journals of the same account have on this device: words that a
 * tab wrote later because it did not know yet, or notes left behind by signing out
 * before they were synced. Runs at every start, because a tab can sleep for days.
 * Returns how many notes and images could not be read.
 */
export const catchUp = Effect.fn("catchUp")(function* (
  active: OpenJournal,
  notes: Notes,
): Effect.fn.Return<number, StoreError, DeviceRegistry | DeviceJournals> {
  const registry = yield* DeviceRegistry;
  const journals = yield* DeviceJournals;
  const known = yield* registry.read;
  const owner = infoOf(known, active.id).account?.id;
  let left = 0;
  for (const { id, account, joinedTo, copied } of known.journals) {
    if (!owner || account?.id !== owner || id === active.id) continue;
    // What was copied to yet another journal says nothing about this one.
    const before = joinedTo === active.id ? copied : {};
    yield* Effect.scoped(
      Effect.gen(function* () {
        const from = yield* journals.open(id);
        if (!from) return;
        // Words of a page that closed in the middle of the move belong to it as well.
        const unread = yield* restoreLastWords(yield* notesOf(from), from.crypto);
        const result = yield* copyJournal(from, active, notes, before);
        left += result.left.length + unread.length;
        const isNews = Object.entries(result.copied).some(([key, at]) => before[key] !== at);
        if (!isNews && joinedTo === active.id) return;
        const change = { joinedTo: active.id, copied: result.copied };
        yield* registry.change((now) => withInfo(now, id, change));
      }),
    );
  }
  return left;
});
