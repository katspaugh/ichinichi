import type { AppDatabase } from "./rxdb/database";
import { parseBackup } from "./parsers";
import { reportError } from "../utils/errorReporter";

async function checksum(blob: Blob) {
  const hash = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return Array.from(new Uint8Array(hash), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

// 4-byte manifest length, 64 ASCII checksum bytes, UTF-8 manifest, then
// raw attachments in manifest order. Slice blobs to avoid base64 expansion.
export async function makeBackup(db: AppDatabase) {
  const notes = (await db.notes.find().exec()).map((doc) => doc.toJSON());
  const images = [];
  const parts: Blob[] = [];
  for (const doc of await db.images.find().exec()) {
    let blob: Blob | undefined;
    try {
      blob = await doc.getAttachment("blob")?.getData();
    } catch (error) {
      reportError("backup.readImage", error);
    }
    images.push({
      ...doc.toJSON(),
      size: blob?.size ?? doc.size,
      digest: blob ? await checksum(blob) : null,
    });
    if (blob) parts.push(blob);
  }
  const data = { format: "ichinichi-1", notes, images };
  const parsed = parseBackup(data);
  if (!parsed) throw new Error("Unsupported journal data");
  const manifest = new Blob([
    JSON.stringify({ format: data.format, ...parsed }),
  ]);
  const header = new DataView(new ArrayBuffer(4));
  header.setUint32(0, manifest.size);
  const file = new Blob(
    [header.buffer, await checksum(manifest), manifest, ...parts],
    { type: "application/octet-stream" },
  );
  return { file, missing: missingImages(parsed), count: notes.length };
}

type Manifest = NonNullable<ReturnType<typeof parseBackup>>;
function missingImages(data: Manifest) {
  const absent = new Set(
    data.images.filter((i) => !i.digest && !i.isDeleted).map((i) => i.id),
  );
  const present = new Set(data.images.filter((i) => i.digest).map((i) => i.id));
  for (const note of data.notes) {
    for (const match of note.content.matchAll(/data-image-id="([^"]+)"/g)) {
      if (!present.has(match[1])) absent.add(match[1]);
    }
  }
  return absent.size;
}

export async function readBackup(file: Blob) {
  const invalid = new Error("Invalid or incomplete Ichinichi backup");
  const header = new DataView(await file.slice(0, 4).arrayBuffer());
  let offset = 68 + header.getUint32(0);
  if (offset > file.size) throw invalid;
  const manifest = file.slice(68, offset);
  if ((await checksum(manifest)) !== (await file.slice(4, 68).text()))
    throw invalid;
  const data = parseBackup(JSON.parse(await manifest.text()));
  if (!data) throw invalid;
  const blobs = new Map<string, Blob>();
  for (const image of data.images) {
    if (!image.digest) continue;
    const blob = file.slice(offset, offset + image.size, image.mimeType);
    if (blob.size !== image.size || (await checksum(blob)) !== image.digest)
      throw invalid;
    blobs.set(image.id, blob);
    offset += image.size;
  }
  if (offset !== file.size) throw invalid;
  return { ...data, blobs, missing: missingImages(data) };
}

export async function restoreBackup(
  db: AppDatabase,
  data: Awaited<ReturnType<typeof readBackup>>,
) {
  let skipped = 0;
  let restoredImages = 0;
  // Check collisions before writing. Never silently attach another day's photo.
  for (const image of data.images) {
    const doc = await db.images.findOne(image.id).exec();
    if (!doc) continue;
    const attachment = doc.getAttachment("blob");
    if (
      doc.noteDate !== image.noteDate ||
      doc.type !== image.type ||
      (attachment &&
        image.digest &&
        (await checksum(await attachment.getData())) !== image.digest)
    ) {
      throw new Error("Conflicting image ID");
    }
  }
  for (const { digest, ...image } of data.images) {
    const blob = data.blobs.get(image.id);
    const existing = await db.images.findOne(image.id).exec();
    if (
      !existing &&
      image.type === "background" &&
      (await db.notes.findOne(image.noteDate).exec())
    ) {
      // A different background on an existing date must not replace the local one.
      const current = await db.images
        .findOne({
          selector: {
            noteDate: image.noteDate,
            type: "background",
            isDeleted: false,
          },
        })
        .exec();
      if (current) continue;
    }
    const doc = existing ?? (await db.images.insert(image));
    if (digest && blob && !doc.getAttachment("blob")) {
      await doc.putAttachment({ id: "blob", data: blob, type: image.mimeType });
      restoredImages++;
    }
  }
  for (const note of data.notes) {
    if (await db.notes.findOne(note.date).exec()) skipped++;
    else await db.notes.insert(note);
  }
  return { skipped, restoredImages, added: data.notes.length - skipped };
}
