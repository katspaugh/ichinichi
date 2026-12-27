# Data Flow

> About the app from before December 27, 2026, in `src`. For the present one see
> [architecture.md](../architecture.md) and [encryption.md](../encryption.md).

How notes and images move between the editor, the device and Supabase.

## On the device

RxDB with Dexie (IndexedDB) is the source for everything on screen. Each user
has a database `ichinichi-<userId>`; without an account it is `ichinichi-local`.
After an expired session or offline start, the last journal still opens until
the user signs out (`src/storage/deviceJournal.ts`).

| Collection | Key | Content |
| --- | --- | --- |
| `notes` | `date` | content, updatedAt, isDeleted, weather, sectionTypes |
| `images` | `id` | metadata, with the image file as an attachment |

A closing page does not wait for the database. An edit is therefore also written
to localStorage until the database has it, and what is left there is stored at the
next start (`src/storage/unsavedEdits.ts`).

**Notes and images are not encrypted on the device.** Encryption happens only on
the way to Supabase.

```text
Editor -> setContent -> 500 ms -> RxDBNoteRepository.save -> RxDB
                                                              |
Calendar and editor <- RxDB subscriptions <-------------------+
```

`sectionTypes` is derived from the content on every write. Deleting a note sets
`isDeleted`, so it can be restored.

## Sync

`startReplication` in `src/storage/rxdb/replication.ts` runs in cloud mode once
the cloud key is available. It restarts when the active key changes.

**Push.** Each changed note is encrypted and written to the `notes` table. An
update only applies if the server still has the `updated_at` that this device
last saw.

**Conflicts.** If the note changed on the server since then,
`src/storage/rxdb/conflictHandler.ts` merges both versions and uploads the result.
`src/utils/mergeNotes.ts` matches entries by their time. If both sides changed the
same entry, it gets the lines of both. An entry deleted on one side stays if the
other wrote in it.

Saving an edit uses the same merge. Every edit says which text it started from, so
a change that arrived from another device meanwhile is not overwritten.

**Pull.** Rows are read in `(_modified, date)` order from the last checkpoint. The
server sets `_modified`. A pull runs when replication starts, when the realtime
channel connects, when the user leaves a day or the page, and when the user asks
for a sync.
Realtime events deliver single rows in between.

**Unreadable notes.** A row that cannot be decrypted is skipped and the local note
stays as it is. The app tries it again on later pulls, because its key may arrive.
Once per session it also compares dates with the server and fetches notes that
are missing or outdated on the device.

If the server rejects a local note because it has a version this device cannot
decrypt, both stay as they are. The app remembers the date
(`src/storage/unsentNotes.ts`), shows a sync error, and does not let the server
version replace the local one. Once the key arrives, the next pull uploads the
local note again, which merges both versions and clears the error. The version
both sides started from is unknown then, so nothing counts as deleted.

**Images.** Encrypted files go to the `note-images` bucket and metadata to
`note_images`. An image that is missing locally is downloaded when it is shown.

The server can read note dates, times, and image metadata, including file names
and sizes. It cannot read note content, weather or image files.

## Old data

Notes from the previous storage format (`dailynotes-unified`) are copied into RxDB
once per device. If some cannot be decrypted, the copy runs again in a later
session.

## Code

- Lifecycle, saving and subscriptions: `src/hooks/useNoteRepository.ts`
- Database and schemas: `src/storage/rxdb/database.ts`, `schemas.ts`
- Repositories: `src/storage/rxdb/noteRepository.ts`, `imageRepository.ts`
- Old data: `src/storage/legacyIDBSource.ts`, `legacyMigration.ts`
- Server schema: `supabase/migrations/`
