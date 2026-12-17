/**
 * Runtime validation for external data (IndexedDB, backups, localStorage JSON,
 * decrypted payloads). Every `as TypeName` on untrusted data should be replaced
 * with a parse function that validates shape and returns `T | null`.
 */

import type { VaultMeta } from "./vault";
// Inlined from legacy domain/notes/noteRecord (module deleted)
export interface NoteRecord {
  version: 1;
  date: string;
  keyId: string;
  ciphertext: string;
  nonce: string;
  updatedAt: string;
}

export interface NoteMetaRecord {
  date: string;
  revision: number;
  serverRevision?: number;
  remoteId?: string | null;
  serverUpdatedAt?: string | null;
  lastSyncedAt?: string | null;
  pendingOp?: "upsert" | "delete" | null;
  deletedAt?: string | null;
}

// ── Helpers ─────────────────────────────────────────────────────────

function isObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

// ── Vault ───────────────────────────────────────────────────────────

function isWrappedKey(v: unknown): v is { iv: string; data: string } {
  return isObject(v) && typeof v.iv === "string" && typeof v.data === "string";
}

export function parseVaultMeta(data: unknown): VaultMeta | null {
  if (!isObject(data)) return null;
  if (data.version !== 1) return null;

  const kdf = data.kdf;
  if (
    !isObject(kdf) ||
    typeof kdf.salt !== "string" ||
    typeof kdf.iterations !== "number"
  )
    return null;

  const wrapped = data.wrapped;
  if (!isObject(wrapped) || !isWrappedKey(wrapped.password)) return null;
  if (wrapped.device !== undefined && !isWrappedKey(wrapped.device))
    return null;

  // Validated above — safe to assert.
  return data as unknown as VaultMeta;
}

// ── Keyring ─────────────────────────────────────────────────────────

export interface KeyringEntry {
  wrappedDek: string;
  dekIv: string;
}

export type KeyringStore = Record<string, KeyringEntry>;

function isKeyringEntry(v: unknown): v is KeyringEntry {
  return (
    isObject(v) &&
    typeof v.wrappedDek === "string" &&
    typeof v.dekIv === "string"
  );
}

export function parseKeyringStore(data: unknown): KeyringStore | null {
  if (!isObject(data)) return null;
  for (const val of Object.values(data)) {
    if (!isKeyringEntry(val)) return null;
  }
  return data as KeyringStore;
}

// ── Cloud DEK Cache ─────────────────────────────────────────────────

export interface CloudDekCachePayload {
  iv: string;
  data: string;
}

export function parseCloudDekCachePayload(
  data: unknown,
): CloudDekCachePayload | null {
  if (!isObject(data)) return null;
  if (typeof data.iv !== "string" || typeof data.data !== "string") return null;
  return data as unknown as CloudDekCachePayload;
}

// ── IDB Note Records ────────────────────────────────────────────────

export function parseNoteRecord(data: unknown): NoteRecord | null {
  if (!isObject(data)) return null;
  if (
    data.version !== 1 ||
    typeof data.date !== "string" ||
    typeof data.keyId !== "string" ||
    typeof data.ciphertext !== "string" ||
    typeof data.nonce !== "string" ||
    typeof data.updatedAt !== "string"
  )
    return null;
  return data as unknown as NoteRecord;
}

export function parseNoteMetaRecord(data: unknown): NoteMetaRecord | null {
  if (!isObject(data)) return null;
  if (typeof data.date !== "string" || typeof data.revision !== "number")
    return null;
  return data as unknown as NoteMetaRecord;
}

// ── Decrypted Note Payload ──────────────────────────────────────────

export function parseDecryptedNotePayload(
  data: unknown,
): { content: string } | null {
  if (!isObject(data)) return null;
  if (typeof data.content !== "string") return null;
  return data as { content: string };
}

// ── Saved Weather ──────────────────────────────────────────────────

import type { SavedWeather } from "../types/index";

export function parseSavedWeather(data: unknown): SavedWeather | null {
  if (!isObject(data)) return null;
  if (
    typeof data.icon !== "string" ||
    typeof data.temperatureHigh !== "number" ||
    typeof data.temperatureLow !== "number" ||
    typeof data.unit !== "string" ||
    typeof data.city !== "string"
  )
    return null;
  if (data.unit !== "C" && data.unit !== "F") return null;
  return {
    icon: data.icon,
    temperatureHigh: data.temperatureHigh,
    temperatureLow: data.temperatureLow,
    unit: data.unit,
    city: data.city,
  };
}

// ── Encrypted Blob Record (from storage bucket) ────────────────────

export interface EncryptedBlobRecord {
  keyId?: string | null;
  ciphertext: string;
  nonce: string;
}

export function parseEncryptedBlobRecord(
  data: unknown,
): EncryptedBlobRecord | null {
  if (!isObject(data)) return null;
  if (typeof data.ciphertext !== "string" || typeof data.nonce !== "string")
    return null;
  if (
    data.keyId !== undefined &&
    data.keyId !== null &&
    typeof data.keyId !== "string"
  )
    return null;
  return data as unknown as EncryptedBlobRecord;
}

// ── IDB Key Arrays ──────────────────────────────────────────────────

export function parseStringArray(data: unknown): string[] | null {
  if (!Array.isArray(data)) return null;
  for (const item of data) {
    if (typeof item !== "string") return null;
  }
  return data as string[];
}

// Model and worker output are validated before entering application state.
export function parseModelClassification(
  value: unknown,
): { labels: string[]; scores: number[] } | null {
  if (
    !isObject(value) ||
    !Array.isArray(value.labels) ||
    !Array.isArray(value.scores)
  )
    return null;
  if (
    !value.labels.every((label): label is string => typeof label === "string")
  )
    return null;
  if (
    !value.scores.every(
      (score): score is number =>
        typeof score === "number" &&
        Number.isFinite(score) &&
        score >= 0 &&
        score <= 1,
    )
  )
    return null;
  if (value.labels.length !== value.scores.length) return null;
  return { labels: value.labels, scores: value.scores };
}

export function parseAutoTagWorkerMessage(
  value: unknown,
): import("../types/autoTags").AutoTagWorkerMessage | null {
  if (!isObject(value)) return null;
  if (
    (value.type === "progress" || value.type === "error") &&
    typeof value.message === "string"
  ) {
    return { type: value.type, message: value.message };
  }
  if (value.type !== "result" || !Array.isArray(value.entries)) return null;
  const entries: Array<{ date: string; tags: string[] }> = [];
  for (const entry of value.entries) {
    if (!isObject(entry) || typeof entry.date !== "string") return null;
    const tags = parseStringArray(entry.tags);
    if (!tags || !tags.every((tag) => /^[a-z][a-z-]*$/.test(tag))) return null;
    entries.push({ date: entry.date, tags });
  }
  return { type: "result", entries };
}

export function parseAutoTagCheckpoints(
  value: unknown,
): import("../types/autoTags").AutoTagCheckpoint[] | null {
  if (!isObject(value) || value.version !== 1 || !Array.isArray(value.entries))
    return null;
  const entries: import("../types/autoTags").AutoTagCheckpoint[] = [];
  for (const entry of value.entries) {
    if (
      !isObject(entry) ||
      typeof entry.date !== "string" ||
      !/^\d{2}-\d{2}-\d{4}$/.test(entry.date) ||
      typeof entry.fingerprint !== "string" ||
      !/^[0-9a-f]{64}$/.test(entry.fingerprint)
    )
      return null;
    const tags = parseStringArray(entry.tags);
    if (!tags || !tags.every((tag) => /^[a-z][a-z-]*$/.test(tag))) return null;
    entries.push({ date: entry.date, fingerprint: entry.fingerprint, tags });
  }
  return entries;
}

import type { ImageDocType, NoteDocType } from "./rxdb/schemas";
import { parseDate } from "../utils/date";
import { sanitizeHtml } from "../utils/sanitize";
import { extractSectionTypes } from "../utils/sectionTypes";

export function parseJournalId(value: unknown): string | null {
  if (!isObject(value) || !isObject(value.user)) return null;
  const id = value.user.id;
  return typeof id === "string" &&
    /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)
    ? id
    : null;
}

function journalDate(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{2}-\d{2}-\d{4}$/.test(value) &&
    !!parseDate(value)
  );
}

function lengthValue(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function parseBackup(value: unknown) {
  if (
    !isObject(value) ||
    value.format !== "ichinichi-1" ||
    !Array.isArray(value.notes) ||
    !Array.isArray(value.images)
  )
    return null;
  const notes: NoteDocType[] = [];
  const images: (ImageDocType & { digest: string | null })[] = [];
  const dates = new Set<string>();
  const ids = new Set<string>();
  for (const n of value.notes) {
    if (
      !isObject(n) ||
      !journalDate(n.date) ||
      dates.has(n.date) ||
      typeof n.updatedAt !== "string" ||
      !Number.isFinite(Date.parse(n.updatedAt)) ||
      typeof n.content !== "string" ||
      typeof n.isDeleted !== "boolean"
    )
      return null;
    const weather = parseSavedWeather(n.weather);
    if (n.weather != null && !weather) return null;
    const content = sanitizeHtml(n.content);
    notes.push({
      date: n.date,
      updatedAt: n.updatedAt,
      content,
      weather,
      isDeleted: n.isDeleted,
      sectionTypes: extractSectionTypes(content),
    });
    dates.add(n.date);
  }
  for (const i of value.images) {
    if (
      !isObject(i) ||
      !journalDate(i.noteDate) ||
      typeof i.id !== "string" ||
      !/^[a-zA-Z0-9_-]{1,36}$/.test(i.id) ||
      ids.has(i.id) ||
      (i.type !== "inline" && i.type !== "background") ||
      typeof i.filename !== "string" ||
      typeof i.createdAt !== "string" ||
      !Number.isFinite(Date.parse(i.createdAt)) ||
      typeof i.isDeleted !== "boolean" ||
      typeof i.mimeType !== "string" ||
      !/^(image\/[a-z0-9.+-]+|application\/octet-stream)$/i.test(i.mimeType) ||
      !lengthValue(i.width) ||
      !lengthValue(i.height) ||
      !lengthValue(i.size) ||
      !(
        i.digest === null ||
        (typeof i.digest === "string" && /^[a-f0-9]{64}$/.test(i.digest))
      )
    )
      return null;
    images.push({
      id: i.id,
      noteDate: i.noteDate,
      type: i.type,
      filename: i.filename,
      createdAt: i.createdAt,
      mimeType: i.mimeType,
      width: i.width,
      height: i.height,
      size: i.size,
      isDeleted: i.isDeleted,
      digest: i.digest,
    });
    ids.add(i.id);
  }
  return { notes, images };
}
