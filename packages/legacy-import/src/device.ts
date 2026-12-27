import { Effect, Option, Schema, type Redacted } from "effect";
import { listDatabases, readAll, readOne, type OldDataUnavailable } from "./databases";
import { openDeviceKeys, openText, setting, type OldKeys } from "./keys";
import {
  CannotRead,
  damagedImage,
  makeNote,
  toTime,
  unreadNote,
  type OldImage,
  type OldJournal,
  type OldNote,
  type UnreadNote,
} from "./oldJournal";
import { decodeWith, openNotes } from "./sealedNotes";
import { readUnsaved, withUnsaved } from "./unsaved";

/** What the old app left on this device. */
export interface OldDevice {
  /** The same id may appear twice, once for each generation of the old storage. */
  readonly journals: ReadonlyArray<OldJournal>;
  /** Some notes are sealed, and the old app's local password would open them. */
  readonly isLocked: boolean;
  /** For notes in the cloud that the account's own keys do not open. */
  readonly keys: OldKeys;
}

const VAULT = "dailynotes-vault";
const SEALED = /^(?:dailynotes-unified|dailynote-(\d+))$/;
const PLAIN = /^rxdb-dexie-ichinichi-(.+)--\d+--(notes|images)$/;

const optionalText = Schema.optional(Schema.NullOr(Schema.String));

/** Only the id is needed to find an image. The old app made up for the rest too. */
const ImageDetails = Schema.Struct({
  id: Schema.String,
  filename: Schema.optional(Schema.Unknown),
  mimeType: Schema.optional(Schema.Unknown),
  width: Schema.optional(Schema.Unknown),
  height: Schema.optional(Schema.Unknown),
  noteDate: Schema.optional(Schema.Unknown),
  isDeleted: Schema.optional(Schema.Unknown),
  /** As for notes below. */
  _deleted: Schema.optional(Schema.Unknown),
});
const decodeDetails = Schema.decodeUnknownOption(ImageDetails);

const SealedNote = Schema.Struct({
  date: Schema.String,
  keyId: optionalText,
  ciphertext: Schema.String,
  nonce: Schema.String,
  updatedAt: optionalText,
});

const SealedImage = Schema.Struct({
  keyId: optionalText,
  ciphertext: Schema.String,
  nonce: Schema.String,
});
const decodeSealedImage = Schema.decodeUnknownOption(SealedImage);

const Deletion = Schema.Struct({ date: Schema.String, deletedAt: Schema.NonEmptyString });
const decodeDeletion = Schema.decodeUnknownOption(Deletion);

const PlainNote = Schema.Struct({
  date: Schema.String,
  content: Schema.String,
  updatedAt: optionalText,
  isDeleted: Schema.optional(Schema.Boolean),
  weather: Schema.optional(Schema.Unknown),
  /** RxDB's own mark, which its storage keeps as text. */
  _deleted: Schema.optional(Schema.Unknown),
});
const decodePlainNote = Schema.decodeUnknownOption(PlainNote);

const Attachment = Schema.Struct({ data: Schema.instanceOf(Blob) });
const decodeAttachment = Schema.decodeUnknownOption(Attachment);

const Accounts = Schema.fromJsonString(Schema.Record(Schema.String, Schema.String));

const decodeKeyId = Schema.decodeUnknownOption(Schema.Struct({ keyId: Schema.String }));

const missing = () => new CannotRead({ reason: "Missing" });

/** An old database, whose images are read later, is read again for each of them. */
const later = (row: Effect.Effect<unknown, OldDataUnavailable>) =>
  Effect.mapError(row, () => new CannotRead({ reason: "Unreachable" }));

const textOr = (fallback: string, value: unknown) => (typeof value === "string" ? value : fallback);
const sizeOf = (value: unknown) => (typeof value === "number" ? value : 0);

function makeImages(
  rows: ReadonlyArray<unknown>,
  bytes: (id: string) => OldImage["bytes"],
): OldImage[] {
  return rows.map((row) => {
    const details = Option.getOrNull(decodeDetails(row));
    if (!details) return damagedImage("device", row);
    const { id } = details;
    return {
      id,
      name: textOr("", details.filename),
      type: textOr("application/octet-stream", details.mimeType),
      width: sizeOf(details.width),
      height: sizeOf(details.height),
      date: textOr("?", details.noteDate),
      isDeleted: details.isDeleted === true || details._deleted === "1",
      place: "device",
      bytes: bytes(id),
    };
  });
}

/** The storage before April 2026: one database per account, notes and images sealed. */
const readSealed = Effect.fnUntraced(function* (name: string, id: string, keys: OldKeys) {
  const [rows, metas, details] = yield* Effect.all([
    readAll(name, "notes"),
    readAll(name, "note_meta"),
    readAll(name, "image_meta"),
  ]);
  const deleted = new Set(
    metas.flatMap((meta) =>
      Option.match(decodeDeletion(meta), { onNone: () => [], onSome: ({ date }) => [date] }),
    ),
  );
  const { notes, unreadNotes } = yield* openNotes(
    "device",
    keys,
    rows,
    decodeWith(SealedNote, (row) => ({
      ...row,
      keyId: row.keyId,
      updatedAt: toTime(row.updatedAt),
      isDeleted: deleted.has(row.date),
    })),
  );
  const images = makeImages(details, (imageId) =>
    Effect.gen(function* () {
      const row = yield* later(readOne(name, "images", imageId));
      if (row === undefined) return yield* missing();
      const stored = Option.getOrNull(decodeSealedImage(row));
      if (!stored) return yield* new CannotRead({ reason: "Damaged" });
      return yield* openText(keys, "image", stored.keyId, stored);
    }),
  );
  const hasSealedImage = details.some((row) =>
    Option.match(decodeKeyId(row), { onNone: () => true, onSome: ({ keyId }) => !keys.has(keyId) }),
  );
  const needsKey = hasSealedImage || unreadNotes.some(({ reason }) => reason === "NoKey");
  const journal: OldJournal = { id, notes, images, unreadNotes, unreadDatabases: [] };
  return { journal, needsKey };
});

/** The storage since April 2026: RxDB on Dexie, one database per collection, not sealed. */
const readPlain = Effect.fnUntraced(function* (name: string, id: string, kind: string) {
  const rows = yield* readAll(name, "docs");
  if (kind === "images") {
    const images = makeImages(rows, (imageId) =>
      Effect.gen(function* () {
        const row = yield* later(readOne(name, "attachments", `${imageId}||blob`));
        const attachment = Option.getOrNull(decodeAttachment(row));
        if (!attachment) return yield* missing();
        return yield* Effect.tryPromise({
          try: async () => new Uint8Array(await attachment.data.arrayBuffer()),
          catch: missing,
        });
      }),
    );
    return { id, notes: [], images, unreadNotes: [], unreadDatabases: [] } satisfies OldJournal;
  }
  const notes: OldNote[] = [];
  const unreadNotes: UnreadNote[] = [];
  for (const row of rows) {
    const stored = Option.getOrNull(decodePlainNote(row));
    const note =
      stored &&
      makeNote("device", {
        ...stored,
        updatedAt: toTime(stored.updatedAt),
        isDeleted: stored.isDeleted === true || stored._deleted === "1",
      });
    if (note) notes.push(note);
    else unreadNotes.push(unreadNote("device", row, "Damaged"));
  }
  return { id, notes, images: [], unreadNotes, unreadDatabases: [] } satisfies OldJournal;
});

/** Whose journal an old sealed database holds. The first one belongs to nobody at first. */
function ownerOf(account: string): string {
  const users = Object.entries(setting("account_users_v1", Accounts) ?? {});
  const owner = users.find(([, id]) => id === account)?.[0];
  return owner ?? (account === "1" ? "local" : `account ${account}`);
}

/**
 * Finds and opens everything the old app stored on this device. `password` is the
 * old app's local password, needed only if the result says `isLocked`.
 */
export const readDevice = Effect.fn("readDevice")(function* (
  password: Redacted.Redacted<string> | null = null,
): Effect.fn.Return<OldDevice, OldDataUnavailable> {
  const names = yield* listDatabases;
  const vault = (key: string) =>
    names.includes(VAULT)
      ? Effect.orElseSucceed(readOne(VAULT, "keys", key), () => undefined)
      : Effect.undefined;
  const { keys, isLocked } = yield* openDeviceKeys(
    { deviceKey: yield* vault("device"), deviceDek: yield* vault("device_dek") },
    password,
  );

  const journals: OldJournal[] = [];
  /** What the current storage has. Edits that it does not have yet were made from this. */
  const isPlainNotes = new Set<OldJournal>();
  let needsKey = false;
  for (const name of names) {
    const sealed = SEALED.exec(name);
    const plain = PLAIN.exec(name);
    if (!sealed && !plain) continue;
    const id = plain ? plain[1] : ownerOf(sealed?.[1] ?? "1");
    const nothing = { id, notes: [], images: [], unreadNotes: [], unreadDatabases: [name] };
    const found = yield* (
      plain
        ? Effect.map(readPlain(name, id, plain[2]), (journal) => ({ journal, needsKey: false }))
        : readSealed(name, id, keys)
    ).pipe(Effect.orElseSucceed(() => ({ journal: nothing, needsKey: false })));
    journals.push(found.journal);
    if (plain?.[2] === "notes") isPlainNotes.add(found.journal);
    needsKey ||= found.needsKey;
  }
  for (const [id, edits] of yield* readUnsaved) {
    const at = journals.findIndex((journal) => journal.id === id && isPlainNotes.has(journal));
    const nothing = { id, notes: [], images: [], unreadNotes: [], unreadDatabases: [] };
    const journal = yield* withUnsaved(journals[at] ?? nothing, edits);
    if (at < 0) journals.push(journal);
    else journals[at] = journal;
  }
  return { journals, keys, isLocked: isLocked && needsKey };
});
