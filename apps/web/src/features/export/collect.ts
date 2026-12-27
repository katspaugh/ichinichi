import {
  BlobId,
  BlobStore,
  JournalCrypto,
  RecordStore,
  StoreDamaged,
  type OpenError,
  type RemoteError,
  type StoreError,
} from "@ichinichi/contracts";
import {
  compareDays,
  decodeNote,
  isBlank,
  MalformedNote,
  type Day,
  type NewerFormat,
  type Note,
} from "@ichinichi/core";
import { Journal, type JournalError } from "@ichinichi/journal";
import { Effect, Result, Schema, SubscriptionRef } from "effect";
import { RemoteImages } from "../../platform/remoteImages";
import { explain } from "../../ui/problems";
import { fileOf, toMarkdown, type ImageInNote } from "./markdown";

/** The note mentions an image that is not stored here. */
export class NoImage extends Schema.TaggedError<NoImage>()("NoImage", {}) {}

/** A readable version from another device waits to be merged. */
export class NotMerged extends Schema.TaggedError<NotMerged>()("NotMerged", {}) {}

type Unreadable = OpenError | MalformedNote | NewerFormat | JournalError | NotMerged;

/** Something that is in the journal, but not in the export. */
export type Missing =
  /** `day` is null if not even that can be read. */
  | { readonly _tag: "Note"; readonly day: Day | null; readonly reason: Unreadable }
  /** The export has the text of this device, but another device wrote more. */
  | { readonly _tag: "NewerVersion"; readonly day: Day; readonly reason: Unreadable }
  | {
      readonly _tag: "Image";
      readonly day: Day;
      readonly name: string;
      readonly reason: OpenError | StoreError | RemoteError | NoImage;
    };

function why({ _tag, ...error }: Missing["reason"]): string {
  switch (_tag) {
    case "NoImage":
      return "It is not on this device.";
    case "Offline":
    case "Unauthorized":
    case "Rejected":
      return "It is not on this device, and the server did not send it.";
    case "NotMerged":
      return "It has just arrived. Export again in a moment.";
    default:
      return explain({ ...error, _tag });
  }
}

/** One line for the user. `nameOf` writes a day. */
export function lineFor(missing: Missing, nameOf: (day: Day) => string): string {
  const reason = why(missing.reason);
  switch (missing._tag) {
    case "Note":
      return `${missing.day ? `Note of ${nameOf(missing.day)}` : "A note of an unknown day"}: ${reason}`;
    case "NewerVersion":
      return `Changes from another device to ${nameOf(missing.day)}: ${reason}`;
    case "Image":
      return `Image ${missing.name ? `${missing.name} ` : ""}of ${nameOf(missing.day)}: ${reason}`;
  }
}

const hasText = (note: Note) => !isBlank(note.blocks);

/**
 * Everything that can be read, and a list of what cannot. `Journal.notes` only
 * reports that some record is unreadable. So this also looks at every stored record,
 * and each one ends up either in the notes or in the list.
 */
const readNotes = Effect.gen(function* () {
  const journal = yield* Journal;
  const store = yield* RecordStore;
  const crypto = yield* JournalCrypto;
  type Stored = Effect.Success<RecordStore["Service"]["list"]>[number];

  const open = (record: Stored, version: "local" | "incoming") => {
    const envelope = version === "local" ? record.local : record.incoming?.envelope;
    return envelope
      ? Effect.result(Effect.flatMap(crypto.open(record.recordId, envelope), decodeNote))
      : Effect.succeed(null);
  };

  const missing: Missing[] = [];
  const read: { readonly record: Stored; readonly note: Note }[] = [];
  // First, so that a note which is written meanwhile is found below.
  const records = yield* store.list;
  for (const id of yield* store.damaged) {
    missing.push({ _tag: "Note", day: null, reason: new StoreDamaged({ id }) });
  }
  for (const record of records) {
    const local = yield* open(record, "local");
    const incoming = yield* open(record, "incoming");
    const theirs = incoming && Result.isSuccess(incoming) ? incoming.success : null;
    if (local && Result.isFailure(local)) {
      missing.push({ _tag: "Note", day: theirs?.day ?? null, reason: local.failure });
      continue;
    }
    if (local) read.push({ record, note: local.success });
    if (!incoming) continue;
    const reason = Result.isFailure(incoming) ? incoming.failure : new NotMerged();
    missing.push(
      local
        ? { _tag: "NewerVersion", day: local.success.day, reason }
        : { _tag: "Note", day: theirs?.day ?? null, reason },
    );
  }

  const notes = yield* journal.notes;
  const found = new Set(notes.map(({ day }) => day));
  for (const { record, note } of read) {
    // Each exported day stands for one record. A second one of that day lies in the
    // wrong place, and the journal ignores it.
    if (!hasText(note) || found.delete(note.day)) continue;
    // Deleted since, or the journal does not accept it.
    const again = yield* store.get(record.recordId);
    const now = again && (yield* open(again, "local"));
    if (now && Result.isSuccess(now) && !hasText(now.success)) continue;
    missing.push({ _tag: "Note", day: note.day, reason: new MalformedNote() });
  }
  return { notes: [...notes].sort((a, b) => compareDays(a.day, b.day)), missing };
});

const endings = new Map([
  ["image/jpeg", "jpg"],
  ["image/svg+xml", "svg"],
]);

/** "png" for "image/png". Only what is safe in a file name. */
const endingOf = (type: string) =>
  endings.get(type) ?? /^image\/([a-z0-9]+)$/.exec(type)?.[1] ?? "bin";

/** From this device, else from the server. */
const readImage = Effect.fnUntraced(function* (id: string) {
  const [blobs, crypto, remote] = [yield* BlobStore, yield* JournalCrypto, yield* RemoteImages];
  if (id === "") return yield* new NoImage();
  const blobId = BlobId.make(id);
  const fetch = yield* SubscriptionRef.get(remote.fetch);
  const envelope = (yield* blobs.get(blobId)) ?? (fetch && (yield* fetch(blobId)));
  return envelope ? yield* crypto.openBlob(blobId, envelope) : yield* new NoImage();
});

export interface Collected {
  /** File names and contents. Images are not worth compressing again. */
  readonly files: ReadonlyMap<string, Uint8Array>;
  readonly notes: number;
  readonly missing: ReadonlyArray<Missing>;
}

/** Turns the journal into files. Fails only if storage cannot be read at all. */
export const collect = Effect.fn("Export.collect")(function* () {
  const { notes, missing } = yield* readNotes;
  const files = new Map<string, Uint8Array>();
  const encoder = new TextEncoder();
  /** Where each image is in the archive, or why it is not. */
  const images = new Map<string, { readonly path: string } | { readonly reason: ImageReason }>();
  let written = 0;

  for (const { day, blocks } of notes) {
    const shown = new Map<string, ImageInNote>();
    toMarkdown(blocks, (image) => {
      shown.set(image.id, image);
      return null;
    });
    let count = 0;
    for (const { id, type, name } of shown.values()) {
      if (!images.has(id)) {
        const bytes = yield* Effect.result(readImage(id));
        if (Result.isSuccess(bytes)) {
          const path = `images/${fileOf(day)}-${++count}.${endingOf(type)}`;
          images.set(id, { path });
          files.set(path, bytes.success);
        } else {
          images.set(id, { reason: bytes.failure });
        }
      }
      const image = images.get(id);
      if (image && "reason" in image) {
        missing.push({ _tag: "Image", day, name, reason: image.reason });
      }
    }
    const markdown = toMarkdown(blocks, ({ id }) => {
      const image = images.get(id);
      return image && "path" in image ? image.path : null;
    });
    if (!markdown) continue;
    files.set(`${fileOf(day)}.md`, encoder.encode(markdown));
    written++;
  }

  // Whoever opens the archive in ten years has not seen the list on the screen.
  if (written > 0 && missing.length > 0) {
    const lines = missing.map((one) => `- ${lineFor(one, fileOf)}`);
    const text = ["These could not be read, so they are not in this export:", "", ...lines, ""];
    files.set("not-exported.txt", encoder.encode(text.join("\n")));
  }
  return { files, notes: written, missing } satisfies Collected;
});
type ImageReason = Extract<Missing, { _tag: "Image" }>["reason"];
