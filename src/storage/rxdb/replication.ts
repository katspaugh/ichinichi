import { replicateRxCollection, RxReplicationState } from "rxdb/plugins/replication";
import type { RxReplicationWriteToMasterRow, WithDeleted } from "rxdb";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Subject, type Observable } from "rxjs";
import type { AppDatabase } from "./database";
import type { NoteDocType, ImageDocType } from "./schemas";
import type { EncryptedNote } from "../../domain/crypto/noteCrypto";
import type { NotePayload } from "../../domain/crypto/e2eeService";
import type { CryptoError } from "../../domain/errors";
import type { Result } from "../../domain/result";
import { reportError } from "../../utils/errorReporter";
import { parseEncryptedBlobRecord, parseSupabaseNoteRow, parseSupabaseImageRow } from "../parsers";
import { bytesToBase64 } from "../cryptoUtils";
import { createUnsentNotes, type UnsentNotes } from "../unsentNotes";
import { extractSectionTypes } from "../../utils/sectionTypes";

export interface ReplicationCrypto {
  encrypt(payload: NotePayload): Promise<Result<EncryptedNote, CryptoError>>;
  decrypt(record: {
    keyId?: string | null;
    ciphertext: string;
    nonce: string;
  }): Promise<Result<NotePayload, CryptoError>>;
}

export interface SupabaseNoteRow {
  date: string;
  key_id: string;
  ciphertext: string;
  nonce: string;
  updated_at: string;
  _modified: string;
  _deleted: boolean;
}

/**
 * Creates a push modifier that encrypts note content before pushing to Supabase.
 */
export function createPushModifier(
  crypto: ReplicationCrypto,
): (doc: NoteDocType) => Promise<SupabaseNoteRow> {
  return async (doc: NoteDocType): Promise<SupabaseNoteRow> => {
    const payload: NotePayload = {
      content: doc.content,
      weather: doc.weather ?? null,
    };

    const result = await crypto.encrypt(payload);
    if (!result.ok) {
      throw new Error(
        `replication.push: encryption failed: ${result.error.message}`,
      );
    }

    const { ciphertext, nonce, keyId } = result.value;

    return {
      date: doc.date,
      key_id: keyId,
      ciphertext,
      nonce,
      updated_at: doc.updatedAt,
      _modified: new Date().toISOString(),
      _deleted: doc.isDeleted,
    };
  };
}

/**
 * Creates a pull modifier that decrypts Supabase rows after pulling.
 *
 * Throws on parse or decrypt failure rather than fabricating a doc with
 * empty content. Returning fake content silently overwrites the local
 * note when the row arrives via downstream replication — turning "I can't
 * decrypt this" into "this note is empty," which is irrecoverable on the
 * client. Callers must catch and skip undecryptable rows so the local
 * state stays untouched until the keyring catches up.
 */
export function createPullModifier(
  crypto: ReplicationCrypto,
): (row: SupabaseNoteRow) => Promise<NoteDocType> {
  return async (row: SupabaseNoteRow): Promise<NoteDocType> => {
    const parsed = parseSupabaseNoteRow(row);
    if (!parsed) {
      throw new Error(
        `replication.pull: invalid Supabase note row for date ${
          (row as unknown as Record<string, unknown>).date as string ?? "<unknown>"
        }`,
      );
    }

    const updatedAt = row.updated_at || new Date().toISOString();

    if (row._deleted) {
      return {
        date: row.date,
        content: "",
        sectionTypes: [],
        updatedAt,
        isDeleted: true,
        weather: null,
      };
    }

    const result = await crypto.decrypt({
      keyId: row.key_id,
      ciphertext: row.ciphertext,
      nonce: row.nonce,
    });

    if (!result.ok) {
      throw new Error(
        `replication.pull: decrypt failed for ${row.date} (key_id=${row.key_id}): ${result.error.message}`,
      );
    }

    const { content, weather } = result.value;

    return {
      date: row.date,
      content,
      sectionTypes: extractSectionTypes(content),
      updatedAt,
      isDeleted: false,
      weather: weather ?? null,
    };
  };
}

// ---------------------------------------------------------------------------
// Image replication interfaces
// ---------------------------------------------------------------------------

export interface ImageReplicationCrypto {
  encryptBlob(blob: Blob): Promise<Result<{
    record: { version: 1; id: string; keyId: string; ciphertext: string; nonce: string };
    sha256: string;
    size: number;
    keyId: string;
  }, CryptoError>>;
  decryptBlob(
    record: { keyId?: string | null; ciphertext: string; nonce: string },
    mimeType: string,
  ): Promise<Result<Blob, CryptoError>>;
}

export interface StorageBucket {
  upload(path: string, blob: Blob): Promise<Result<string, string>>;
  download(path: string): Promise<Result<Blob, string>>;
}

export interface SupabaseImageRow {
  id: string;
  note_date: string;
  type: "background" | "inline";
  filename: string;
  mime_type: string;
  width: number;
  height: number;
  size: number;
  created_at: string;
  key_id: string;
  nonce: string;
  sha256: string;
  _modified: string;
  _deleted: boolean;
}

/**
 * Creates a push modifier that encrypts an image blob and uploads the ciphertext
 * to a storage bucket, returning a Supabase image row.
 */
export function createImagePushModifier(
  crypto: ImageReplicationCrypto,
  bucket: StorageBucket,
  userId: string,
): (doc: ImageDocType, blob: Blob) => Promise<SupabaseImageRow> {
  return async (doc: ImageDocType, blob: Blob): Promise<SupabaseImageRow> => {
    const encResult = await crypto.encryptBlob(blob);
    if (!encResult.ok) {
      throw new Error(
        `imageReplication.push: encryption failed: ${encResult.error.message}`,
      );
    }

    const { record, sha256, keyId } = encResult.value;

    const ciphertextBlob = new Blob([JSON.stringify(record)], {
      type: "application/octet-stream",
    });

    const uploadPath = imageBlobPath(userId, doc.noteDate, doc.id);
    const uploadResult = await bucket.upload(uploadPath, ciphertextBlob);
    if (!uploadResult.ok) {
      throw new Error(
        `imageReplication.push: bucket upload failed: ${uploadResult.error}`,
      );
    }

    return {
      id: doc.id,
      note_date: doc.noteDate,
      type: doc.type,
      filename: doc.filename,
      mime_type: doc.mimeType,
      width: doc.width,
      height: doc.height,
      size: doc.size,
      created_at: doc.createdAt,
      key_id: keyId,
      nonce: record.nonce,
      sha256,
      _modified: new Date().toISOString(),
      _deleted: doc.isDeleted,
    };
  };
}

/**
 * Creates a pull modifier that downloads an encrypted image blob from the bucket
 * and decrypts it, returning both the ImageDocType and the decrypted Blob.
 */
export function createImagePullModifier(
  crypto: ImageReplicationCrypto,
  bucket: StorageBucket,
  userId: string,
): (row: SupabaseImageRow) => Promise<{ doc: ImageDocType; blob: Blob | null }> {
  return async (
    row: SupabaseImageRow,
  ): Promise<{ doc: ImageDocType; blob: Blob | null }> => {
    const parsed = parseSupabaseImageRow(row);
    if (!parsed) {
      reportError("imageReplication.pull", { type: "ParseError", message: "Invalid Supabase image row" });
      return {
        doc: {
          id: (row as unknown as Record<string, unknown>).id as string ?? "",
          noteDate: "",
          type: "inline",
          filename: "",
          mimeType: "application/octet-stream",
          width: 0,
          height: 0,
          size: 0,
          createdAt: "",
          isDeleted: true,
        },
        blob: null,
      };
    }

    const doc: ImageDocType = {
      id: parsed.id,
      noteDate: parsed.note_date,
      type: parsed.type,
      filename: parsed.filename,
      mimeType: parsed.mime_type,
      width: parsed.width,
      height: parsed.height,
      size: parsed.size,
      createdAt: parsed.created_at,
      isDeleted: parsed._deleted,
    };

    if (parsed._deleted) {
      return { doc, blob: null };
    }

    let downloadResult = await bucket.download(imageBlobPath(userId, parsed.note_date, parsed.id));
    if (!downloadResult.ok) {
      // Fall back to legacy path (pre-E2EE rewrite: userId/imageId without noteDate or .enc)
      downloadResult = await bucket.download(legacyImageBlobPath(userId, parsed.id));
    }
    if (!downloadResult.ok) {
      reportError("imageReplication.pull: bucket download failed", {
        type: "Unknown",
        message: downloadResult.error,
      });
      return { doc, blob: null };
    }

    const encRecord = await parseOrFallbackEncryptedBlob(downloadResult.value, parsed.key_id, parsed.nonce);
    if (!encRecord) {
      reportError("imageReplication.pull: invalid encrypted record", {
        type: "Corrupt",
        message: "Encrypted blob record failed validation",
      });
      return { doc, blob: null };
    }

    const decryptResult = await crypto.decryptBlob(
      { keyId: parsed.key_id, ciphertext: encRecord.ciphertext, nonce: encRecord.nonce },
      parsed.mime_type,
    );

    if (!decryptResult.ok) {
      reportError("imageReplication.pull: decryption failed", decryptResult.error);
      return { doc, blob: null };
    }

    return { doc, blob: decryptResult.value };
  };
}

/**
 * Adapts an E2eeService into the ImageReplicationCrypto interface.
 */
export function createImageCryptoAdapter(e2ee: {
  encryptImageBlob(blob: Blob): Promise<{
    record: { version: 1; id: string; keyId: string; ciphertext: string; nonce: string };
    sha256: string;
    size: number;
    keyId: string;
  } | null>;
  decryptImageRecord(
    record: { keyId?: string | null; ciphertext: string; nonce: string },
    mimeType: string,
  ): Promise<Blob | null>;
}): ImageReplicationCrypto {
  return {
    async encryptBlob(blob) {
      try {
        const result = await e2ee.encryptImageBlob(blob);
        if (!result) return { ok: false, error: { type: "EncryptFailed" as const, message: "Image encryption returned null" } };
        return { ok: true, value: result };
      } catch (error) {
        return { ok: false, error: { type: "Unknown" as const, message: error instanceof Error ? error.message : "Encryption failed" } };
      }
    },
    async decryptBlob(record, mimeType) {
      try {
        const result = await e2ee.decryptImageRecord(record, mimeType);
        if (!result) return { ok: false, error: { type: "DecryptFailed" as const, message: "Image decryption returned null" } };
        return { ok: true, value: result };
      } catch (error) {
        return { ok: false, error: { type: "Unknown" as const, message: error instanceof Error ? error.message : "Decryption failed" } };
      }
    },
  };
}

/**
 * Creates a RemoteBlobFetcher that downloads encrypted blobs from Supabase
 * storage and decrypts them for local display.
 */
export function createRemoteBlobFetcher(
  supabase: SupabaseClient,
  crypto: ImageReplicationCrypto,
  userId: string,
): import("./imageRepository").RemoteBlobFetcher {
  const bucket = createSupabaseBucket(supabase);
  return {
    async fetch(imageId: string, noteDate: string, mimeType: string): Promise<Blob | null> {
      let downloadResult = await bucket.download(imageBlobPath(userId, noteDate, imageId));
      if (!downloadResult.ok) {
        // Fall back to legacy path (pre-E2EE rewrite: userId/imageId without noteDate or .enc)
        downloadResult = await bucket.download(legacyImageBlobPath(userId, imageId));
      }
      if (!downloadResult.ok) {
        reportError("remoteBlobFetcher.fetch: download failed", downloadResult.error);
        return null;
      }

      // Fetch nonce/key_id from the DB row for legacy blob fallback
      const { data: row } = await supabase
        .from("note_images")
        .select("key_id, nonce")
        .eq("id", imageId)
        .eq("user_id", userId)
        .single();

      const encRecord = await parseOrFallbackEncryptedBlob(
        downloadResult.value,
        row?.key_id ?? "",
        row?.nonce ?? "",
      );
      if (!encRecord) {
        reportError("remoteBlobFetcher.fetch: parse failed", "Could not parse encrypted blob");
        return null;
      }

      const decryptResult = await crypto.decryptBlob(encRecord, mimeType);
      if (!decryptResult.ok) {
        reportError("remoteBlobFetcher.fetch: decrypt failed", decryptResult.error);
        return null;
      }
      return decryptResult.value;
    },
  };
}

export interface ReplicationHandle {
  notes: RxReplicationState<NoteDocType, ReplicationCheckpoint>;
  images: RxReplicationState<ImageDocType, ReplicationCheckpoint> | null;
  /** Number of notes that are only on this device, see UnsentNotes. */
  unsentCount$: Observable<number>;
  cancel(): void;
}

interface ReplicationCheckpoint {
  id: string;
  modified: string;
}

// Pre-E2EE images stored raw ciphertext in the blob with nonce/keyId in the DB
// row. New images store a JSON envelope: { version, id, keyId, ciphertext, nonce }.
// Try JSON first; fall back to treating the blob as raw ciphertext using DB metadata.
async function parseOrFallbackEncryptedBlob(
  blob: Blob,
  keyId: string,
  nonce: string,
): Promise<import("../parsers").EncryptedBlobRecord | null> {
  try {
    const text = await blob.text();
    const record = parseEncryptedBlobRecord(JSON.parse(text));
    if (record) return record;
  } catch {
    // Not JSON — treat as legacy raw ciphertext
  }
  try {
    const buffer = await blob.arrayBuffer();
    const ciphertext = bytesToBase64(new Uint8Array(buffer));
    return { keyId, ciphertext, nonce };
  } catch {
    return null;
  }
}

// Image blob storage path. Changed from `userId/imageId` (no extension) in the
// initial RxDB migration to `userId/noteDate/imageId.enc` in the E2EE rewrite.
// Downloads must try the current path first, then fall back to the legacy path
// so that images pushed before the path change are still reachable.
function imageBlobPath(userId: string, noteDate: string, imageId: string): string {
  return `${userId}/${noteDate}/${imageId}.enc`;
}
function legacyImageBlobPath(userId: string, imageId: string): string {
  return `${userId}/${imageId}`;
}

function createSupabaseBucket(supabase: SupabaseClient): StorageBucket {
  return {
    async upload(path, blob) {
      const { error } = await supabase.storage
        .from("note-images")
        .upload(path, blob, { upsert: true });
      if (error) return { ok: false, error: error.message };
      return { ok: true, value: path };
    },
    async download(path) {
      const { data, error } = await supabase.storage
        .from("note-images")
        .download(path);
      if (error || !data) return { ok: false, error: error?.message ?? "download failed" };
      return { ok: true, value: data };
    },
  };
}

// ---------------------------------------------------------------------------
// Custom pull/push handlers — bypasses replicateSupabase's addDocEqualityToQuery
// which assumes schema field names match Supabase column names (broken by E2EE).
// ---------------------------------------------------------------------------

// Supabase returns at most 1000 rows per request by default.
const DATE_PAGE_SIZE = 1000;
const FETCH_CHUNK_SIZE = 100;

async function listServerNotes(supabase: SupabaseClient): Promise<{ date: string; updated_at: string }[]> {
  const notes: { date: string; updated_at: string }[] = [];
  for (let from = 0; ; from += DATE_PAGE_SIZE) {
    const { data, error } = await supabase
      .from("notes")
      .select("date, updated_at")
      .eq("_deleted", false)
      .order("date", { ascending: true })
      .range(from, from + DATE_PAGE_SIZE - 1);
    if (error) throw error;
    notes.push(...(data ?? []));
    if ((data ?? []).length < DATE_PAGE_SIZE) return notes;
  }
}

/**
 * Pulls notes changed since the checkpoint, then once per session looks for
 * notes the checkpoint has already passed but this device does not have.
 *
 * A row that cannot be decrypted (its key is not in this device's keyring yet)
 * is skipped, so it neither stalls the batch nor overwrites the local doc. The
 * checkpoint still moves past it, and RxDB would never ask for it again.
 */
export function createNotesPullHandler(
  supabase: SupabaseClient,
  pullMod: (row: SupabaseNoteRow) => Promise<NoteDocType>,
  /** updatedAt of every local note, by date. */
  getLocalNotes: () => Promise<Map<string, string>>,
  unsent: UnsentNotes,
  /** Uploads the local note, which merges it with the server version. */
  uploadAgain: (date: string) => Promise<void>,
) {
  const seen = new Set<string>();
  // Dates still to fetch. A key can arrive while replication is running, so
  // rows that fail to decrypt stay here and are tried again on the next pull.
  const skipped = new Set<string>();
  let comparedWithServer = false;

  async function decryptRows(rows: Record<string, unknown>[]): Promise<WithDeleted<NoteDocType>[]> {
    const documents: WithDeleted<NoteDocType>[] = [];
    let local: Promise<Map<string, string>> | undefined;
    const localTimeOf = async (date: string) => (await (local ??= getLocalNotes())).get(date);
    for (const r of rows) {
      const date = r.date as string;
      const isRetry = skipped.has(date);
      seen.add(date);
      if (unsent.has(date)) {
        const localTime = await localTimeOf(date);
        const isGone = localTime === undefined;
        if (isGone || Date.parse(localTime) === Date.parse(r.updated_at as string)) unsent.remove(date);
      }
      try {
        const doc = await pullMod(r as unknown as SupabaseNoteRow);
        skipped.delete(date);
        // RxDB would replace the local text, which exists nowhere else
        if (unsent.has(date)) await uploadAgain(date);
        else documents.push({ ...doc, _deleted: doc.isDeleted });
      } catch (err) {
        skipped.add(date);
        // An accepted upload would have given the server the local time
        const localTime = await localTimeOf(date);
        if (localTime && Date.parse(localTime) > Date.parse(r.updated_at as string)) unsent.add(date);
        if (!isRetry) reportError("replication.pull", err);
      }
    }
    return documents;
  }

  async function fetchPage(checkpoint: ReplicationCheckpoint | undefined, batchSize: number) {
    let query = supabase.from("notes").select("*");
    if (checkpoint) {
      query = query.or(
        `_modified.gt.${checkpoint.modified},and(_modified.eq.${checkpoint.modified},date.gt.${checkpoint.id})`,
      );
    }
    query = query.order("_modified", { ascending: true }).order("date", { ascending: true }).limit(batchSize);
    const { data, error } = await query;
    if (error) throw error;
    return (data ?? []) as Record<string, unknown>[];
  }

  async function outdatedCheck() {
    const local = await getLocalNotes();
    return (date: string, serverTime: string) => {
      const localTime = local.get(date);
      return localTime === undefined || Date.parse(localTime) < Date.parse(serverTime);
    };
  }

  /** Finds notes on the server that are missing or outdated on this device. */
  async function findSkipped(): Promise<string[]> {
    const isOutdated = await outdatedCheck();
    const rows = await listServerNotes(supabase);
    return rows
      .filter(({ date, updated_at }) => isOutdated(date, updated_at) && !seen.has(date))
      .map(({ date }) => date);
  }

  /** Adds to `documents` chunk by chunk, so a failed request loses nothing. */
  async function fetchDates(dates: string[], documents: WithDeleted<NoteDocType>[]) {
    for (let i = 0; i < dates.length; i += FETCH_CHUNK_SIZE) {
      const { data, error } = await supabase
        .from("notes")
        .select("*")
        .in("date", dates.slice(i, i + FETCH_CHUNK_SIZE));
      if (error) throw error;
      const fetched = await decryptRows(data ?? []);
      // The user may have written a note here while the server's was unreadable
      const isOutdated = await outdatedCheck();
      documents.push(...fetched.filter((doc) => isOutdated(doc.date, doc.updatedAt)));
    }
  }

  return async (checkpoint: ReplicationCheckpoint | undefined, batchSize: number) => {
    const documents: WithDeleted<NoteDocType>[] = [];
    // Pages do not return a row again that did not change since an earlier session
    const toRetry = [...skipped, ...unsent.dates()];
    let reachedEnd = false;
    // RxDB stops pulling when it gets fewer documents than it asked for, so
    // keep reading until skipped rows are made up for or nothing is left.
    while (!reachedEnd && documents.length < batchSize) {
      const rows = await fetchPage(checkpoint, batchSize);
      const last = rows.at(-1);
      if (last) checkpoint = { id: last.date as string, modified: last._modified as string };
      documents.push(...(await decryptRows(rows)));
      reachedEnd = rows.length < batchSize;
    }

    if (reachedEnd) {
      try {
        if (!comparedWithServer) toRetry.push(...(await findSkipped()));
        // The pages above may have delivered some of them already
        const delivered = new Set(documents.map((doc) => doc.date));
        await fetchDates([...new Set(toRetry)].filter((date) => !delivered.has(date)), documents);
        comparedWithServer = true;
      } catch (err) {
        // Regular sync must not fail with this step
        reportError("replication.pullSkipped", err);
      }
    }

    return { documents, checkpoint };
  };
}

export function createNotesPushHandler(
  supabase: SupabaseClient,
  pushMod: (doc: NoteDocType) => Promise<SupabaseNoteRow>,
  pullMod: (row: SupabaseNoteRow) => Promise<NoteDocType>,
  userId: string,
  unsent: UnsentNotes,
) {
  type Row = Record<string, unknown> & { date: string };
  /**
   * Nonces of the versions sent from here. Each encryption makes a new one, while
   * two devices can save a note at the same time.
   */
  const sent = new Set<string>();

  /** Returns false if the server already has a note for that day. */
  async function insert(row: Row): Promise<boolean> {
    const { error } = await supabase.from("notes").insert(row);
    if (error && error.code !== "23505") throw error;
    return !error;
  }

  /**
   * Returns false if the server version is no longer the one from `serverTime`.
   *
   * Compares updated_at (deterministic plaintext field) rather than
   * ciphertext/nonce. AES-GCM encryption is non-deterministic: re-encrypting the
   * same payload produces different ciphertext each time, so comparing on
   * ciphertext would always mismatch and treat every push as a conflict.
   */
  async function update(row: Row, serverTime: string): Promise<boolean> {
    const { data, error } = await supabase.from("notes")
      .update(row)
      .eq("date", row.date)
      .eq("user_id", userId)
      .eq("updated_at", serverTime)
      .select();
    if (error) throw error;
    return !!data && data.length > 0;
  }

  /**
   * The server has another version. Returns it, or null if there is no conflict
   * to resolve.
   */
  async function fetchConflict(
    row: Row,
    change: RxReplicationWriteToMasterRow<NoteDocType>,
  ): Promise<WithDeleted<NoteDocType> | null> {
    const { date } = row;
    const { data, error } = await supabase.from("notes").select("*").eq("date", date).limit(1);
    // RxDB takes a note without a reported conflict for uploaded, so fail instead
    if (error) throw error;
    const server = data?.[0] as unknown as SupabaseNoteRow | undefined;

    // Either the note is gone, or RxDB does not know that an earlier upload from
    // here arrived, for example because the reply was lost. That is no conflict.
    if (!server || sent.has(server.nonce)) {
      const isAccepted = server ? await update(row, server.updated_at) : await insert(row);
      if (!isAccepted) return fetchConflict(row, change);
      unsent.remove(date);
      return null;
    }

    try {
      const doc = await pullMod(server);
      // RxDB takes the refused note for the common version of both sides, which
      // would make text look deleted. This relies on RxDB passing this same object
      // to the conflict handler. twoDevices.test.tsx fails if that changes.
      if (unsent.has(date)) change.assumedMasterState = undefined;
      return { ...doc, _deleted: doc.isDeleted };
    } catch (err) {
      // Failing here would hold up every other note for as long as the key is missing
      unsent.add(date);
      reportError("replication.push.fetchConflict", err);
      return null;
    }
  }

  return async (rows: RxReplicationWriteToMasterRow<NoteDocType>[]): Promise<WithDeleted<NoteDocType>[]> => {
    const conflicts: WithDeleted<NoteDocType>[] = [];
    await Promise.all(rows.map(async (change) => {
      const { newDocumentState, assumedMasterState } = change;
      const { _modified: _, ...encrypted } = await pushMod(newDocumentState);
      const row: Row = { ...encrypted, user_id: userId };
      const commonTime = assumedMasterState?.updatedAt;
      sent.add(encrypted.nonce);
      const isAccepted = commonTime === undefined ? await insert(row) : await update(row, commonTime);
      if (isAccepted) {
        unsent.remove(row.date);
      } else {
        const conflict = await fetchConflict(row, change);
        if (conflict) conflicts.push(conflict);
      }
    }));
    return conflicts;
  };
}

function createImagesPullHandler(
  supabase: SupabaseClient,
  imgPull: (row: SupabaseImageRow) => Promise<{ doc: ImageDocType; blob: Blob | null }>,
  pendingBlobs: Map<string, { blob: Blob; mimeType: string }>,
) {
  return async (checkpoint: ReplicationCheckpoint | undefined, batchSize: number) => {
    let query = supabase.from("note_images").select("*");
    if (checkpoint) {
      query = query.or(
        `_modified.gt.${checkpoint.modified},and(_modified.eq.${checkpoint.modified},id.gt.${checkpoint.id})`,
      );
    }
    query = query.order("_modified", { ascending: true }).order("id", { ascending: true }).limit(batchSize);

    const { data, error } = await query;
    if (error) throw error;
    const rows = data ?? [];
    const last = rows.length > 0 ? rows[rows.length - 1] : undefined;
    const documents: WithDeleted<ImageDocType>[] = await Promise.all(
      rows.map(async (r: Record<string, unknown>) => {
        const { doc, blob } = await imgPull(r as unknown as SupabaseImageRow);
        if (blob) pendingBlobs.set(doc.id, { blob, mimeType: doc.mimeType });
        return { ...doc, _deleted: doc.isDeleted };
      }),
    );
    return {
      documents,
      checkpoint: last ? { id: last.id as string, modified: last._modified as string } : undefined,
    };
  };
}

function createImagesPushHandler(
  supabase: SupabaseClient,
  db: AppDatabase,
  imgPush: (doc: ImageDocType, blob: Blob) => Promise<SupabaseImageRow>,
  userId: string,
) {
  async function fetchConflict(id: string): Promise<WithDeleted<ImageDocType> | null> {
    const { data, error } = await supabase.from("note_images").select("*").eq("id", id).limit(1);
    if (error || !data || data.length === 0) return null;
    const r = data[0];
    const doc: ImageDocType = {
      id: r.id, noteDate: r.note_date, type: r.type, filename: r.filename,
      mimeType: r.mime_type, width: r.width, height: r.height, size: r.size,
      createdAt: r.created_at, isDeleted: r._deleted,
    };
    return { ...doc, _deleted: doc.isDeleted };
  }

  return async (rows: RxReplicationWriteToMasterRow<ImageDocType>[]): Promise<WithDeleted<ImageDocType>[]> => {
    const conflicts: WithDeleted<ImageDocType>[] = [];
    await Promise.all(rows.map(async (row) => {
      const imageDoc = row.newDocumentState;
      const rxDoc = await db.images.findOne(imageDoc.id).exec();
      const attachment = rxDoc?.getAttachment("blob");
      const blob = attachment ? await attachment.getData() : new Blob();
      const supaRow: Record<string, unknown> = { ...(await imgPush(imageDoc, blob)), user_id: userId };
      delete supaRow._modified;

      if (!row.assumedMasterState) {
        const { error } = await supabase.from("note_images").insert(supaRow);
        if (error) {
          if (error.code === "23505") {
            const c = await fetchConflict(supaRow.id as string);
            if (c) conflicts.push(c);
          } else { throw error; }
        }
      } else {
        const { data, error } = await supabase.from("note_images")
          .update(supaRow).eq("id", supaRow.id as string).eq("user_id", userId).select();
        if (error) throw error;
        if (!data || data.length === 0) {
          const c = await fetchConflict(supaRow.id as string);
          if (c) conflicts.push(c);
        }
      }
    }));
    return conflicts;
  };
}

// ---------------------------------------------------------------------------
// Realtime
// ---------------------------------------------------------------------------

function setupRealtime<DocType>(
  supabase: SupabaseClient,
  tableName: string,
  primaryKey: string,
  repl: RxReplicationState<DocType, ReplicationCheckpoint>,
  /** Returns null to ignore the event. */
  toDoc: (row: Record<string, unknown>) => Promise<WithDeleted<DocType> | null>,
) {
  return supabase
    .channel(`realtime:${tableName}`)
    .on("postgres_changes", { event: "*", schema: "public", table: tableName }, (payload) => {
      if (payload.eventType === "DELETE") return;
      const row = payload.new as Record<string, unknown>;
      void toDoc(row)
        .then((doc) => {
          if (!doc) return;
          repl.emitEvent({
            checkpoint: { id: row[primaryKey] as string, modified: row._modified as string },
            documents: [doc],
          });
        })
        .catch((err) => {
          // toDoc may throw on decrypt/parse failure (see createPullModifier).
          // Swallowing here is intentional: skip the realtime event rather
          // than letting an unhandled rejection propagate or — worse —
          // emitting a fabricated empty doc into local storage.
          reportError(`replication.realtime.${tableName}`, err);
        });
    })
    .subscribe((status) => {
      if (status === "SUBSCRIBED") repl.emitEvent("RESYNC");
    });
}

/**
 * Starts Supabase replication for notes and optionally images.
 *
 * Uses replicateRxCollection with custom handlers instead of replicateSupabase
 * because the Supabase plugin's addDocEqualityToQuery builds WHERE clauses from
 * RxDB schema property names (content, updatedAt, isDeleted) that don't match
 * the Supabase column names (ciphertext, updated_at, _deleted). With E2EE the
 * column/schema mismatch is unavoidable, and conflict documents from the push
 * handler bypass the pull modifier — leaking ciphertext into local storage if
 * column names match schema fields.
 */
export function startReplication(
  db: AppDatabase,
  supabase: SupabaseClient,
  crypto: ReplicationCrypto,
  userId: string,
  imageCrypto?: ImageReplicationCrypto | null,
): ReplicationHandle {
  const pushMod = createPushModifier(crypto);
  const pullMod = createPullModifier(crypto);
  const unsent = createUnsentNotes(userId);
  const getLocalNotes = async () => {
    const docs = await db.notes.find().exec();
    return new Map(docs.map((doc) => [doc.date, doc.updatedAt]));
  };

  const notesReplication = replicateRxCollection<NoteDocType, ReplicationCheckpoint>({
    replicationIdentifier: `notes-supabase-${userId}`,
    collection: db.notes,
    pull: {
      handler: createNotesPullHandler(supabase, pullMod, getLocalNotes, unsent, async (date) => {
        const doc = await db.notes.findOne(date).exec();
        await doc?.incrementalPatch({ updatedAt: new Date().toISOString() });
      }),
      stream$: new Subject<
        { checkpoint: ReplicationCheckpoint; documents: WithDeleted<NoteDocType>[] } | "RESYNC"
      >().asObservable(),
    },
    push: {
      handler: createNotesPushHandler(supabase, pushMod, pullMod, userId, unsent),
    },
  });

  // Earlier versions of the app took notes for uploaded that the server refused.
  // Once everything is sent, a note that is still newer here is such a note.
  async function findRefused() {
    await notesReplication.awaitInitialReplication();
    const local = await getLocalNotes();
    await notesReplication.awaitInSync();
    const refused = (await listServerNotes(supabase)).filter(
      ({ date, updated_at }) => Date.parse(local.get(date) ?? "") > Date.parse(updated_at) && !unsent.has(date),
    );
    if (refused.length === 0 || notesReplication.isStopped()) return;
    for (const { date } of refused) unsent.add(date);
    notesReplication.reSync();
  }
  findRefused().catch((err) => {
    if (!notesReplication.isStopped()) reportError("replication.findRefused", err);
  });

  const notesSub = setupRealtime(supabase, "notes", "date", notesReplication, async (row) => {
    const doc = await pullMod(row as unknown as SupabaseNoteRow);
    // The pull handler decides about these; it also knows if the local note is gone
    return unsent.has(doc.date) ? null : { ...doc, _deleted: doc.isDeleted };
  });

  // --- Image replication ---
  let imagesReplication: RxReplicationState<ImageDocType, ReplicationCheckpoint> | null = null;
  let imagesSub: { unsubscribe(): void } | null = null;
  const pendingBlobs = new Map<string, { blob: Blob; mimeType: string }>();
  let imageHookActive = false;

  if (imageCrypto) {
    const bucket = createSupabaseBucket(supabase);
    const imgPush = createImagePushModifier(imageCrypto, bucket, userId);
    const imgPull = createImagePullModifier(imageCrypto, bucket, userId);

    imageHookActive = true;
    db.images.postInsert(async (plainData, rxDoc) => {
      if (!imageHookActive) return;
      const entry = pendingBlobs.get(plainData.id);
      if (!entry) return;
      pendingBlobs.delete(plainData.id);
      try {
        await rxDoc.putAttachment({ id: "blob", data: entry.blob, type: entry.mimeType });
      } catch (attachErr) {
        reportError("imageReplication.pull: attachment store failed", attachErr);
      }
    }, false);

    imagesReplication = replicateRxCollection<ImageDocType, ReplicationCheckpoint>({
      replicationIdentifier: `images-supabase-${userId}`,
      collection: db.images,
      pull: {
        handler: createImagesPullHandler(supabase, imgPull, pendingBlobs),
        stream$: new Subject<
          { checkpoint: ReplicationCheckpoint; documents: WithDeleted<ImageDocType>[] } | "RESYNC"
        >().asObservable(),
      },
      push: {
        handler: createImagesPushHandler(supabase, db, imgPush, userId),
      },
    });

    imagesSub = setupRealtime(supabase, "note_images", "id", imagesReplication, async (row) => {
      const { doc, blob } = await imgPull(row as unknown as SupabaseImageRow);
      if (blob) pendingBlobs.set(doc.id, { blob, mimeType: doc.mimeType });
      return { ...doc, _deleted: doc.isDeleted };
    });
  }

  return {
    notes: notesReplication,
    images: imagesReplication,
    unsentCount$: unsent.count$,
    cancel() {
      void notesReplication.cancel();
      notesSub.unsubscribe();
      if (imagesReplication) void imagesReplication.cancel();
      if (imagesSub) imagesSub.unsubscribe();
      imageHookActive = false;
      pendingBlobs.clear();
    },
  };
}
