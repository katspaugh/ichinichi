import { Array, Clock, Effect, Option, Order, Schema } from "effect";
import { isBlank, mergeContent } from "@ichinichi/core";
import { toBlocks } from "./html";
import { makeNote, unreadNote, type OldJournal } from "./oldJournal";

/** One for each day and tab, and one for an entry that was not finished. */
const KEY = /^dailynote_unsaved_edit_v1_ichinichi-(.+)_([^_]+)_[^_]+$/;

const Edit = Schema.Struct({
  date: Schema.String,
  /** The whole day. */
  content: Schema.String,
  /** What `content` was made from. */
  base: Schema.String,
});
const decodeEdit = Schema.decodeUnknownOption(Schema.fromJsonString(Edit));

/** By journal. The old app keeps edits here until its database has them. Only ever read. */
export const readUnsaved = Effect.sync(() => {
  const keys = Array.makeBy(localStorage.length, (index) => localStorage.key(index) ?? "");
  const found = keys.flatMap((key) => {
    const [, id, name] = KEY.exec(key) ?? [];
    return id ? [{ id, isDraft: name === "draft", stored: localStorage.getItem(key) }] : [];
  });
  // What is being written was made from the other edits.
  const inOrder = Array.sortWith(found, ({ isDraft }) => isDraft, Order.Boolean);
  return new Map(Object.entries(Array.groupBy(inOrder, ({ id }) => id)));
});

type Unsaved = Effect.Success<typeof readUnsaved> extends Map<string, infer Edits> ? Edits : never;

/** Does what the old app would do at its next start. */
export const withUnsaved = Effect.fnUntraced(function* (journal: OldJournal, edits: Unsaved) {
  const notes = new Map(journal.notes.map((note) => [note.day, note]));
  const unreadNotes = [...journal.unreadNotes];
  // Not stored, but nothing on this device is newer.
  const updatedAt = yield* Clock.currentTimeMillis;
  for (const { stored } of edits) {
    const edit = Option.getOrNull(decodeEdit(stored));
    const note = edit && makeNote("device", { ...edit, updatedAt, isDeleted: false });
    if (!note) {
      unreadNotes.push(unreadNote("device", edit, "Damaged"));
      continue;
    }
    const before = notes.get(note.day);
    if (!before) {
      notes.set(note.day, note);
      continue;
    }
    const { blocks, weather } = mergeContent(
      { blocks: toBlocks(edit.base), weather: null },
      note,
      { ...before, blocks: before.isDeleted ? [] : before.blocks },
    );
    // What was cleared can still be restored.
    const isCleared = isBlank(blocks);
    notes.set(note.day, {
      ...before,
      blocks: isCleared ? before.blocks : blocks,
      weather,
      isDeleted: isCleared,
      updatedAt,
    });
  }
  return { ...journal, notes: [...notes.values()], unreadNotes } satisfies OldJournal;
});
