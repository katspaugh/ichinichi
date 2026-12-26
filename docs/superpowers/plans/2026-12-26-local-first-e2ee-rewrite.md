# Local-first E2EE Rewrite Implementation Plan

> **For agentic workers:** each task below is one sub-stream with its own branch
> and pull request into the epic branch. Work test-first and commit often.

**Goal:** Replace the current app with a local-first, end-to-end encrypted one
built from modules whose boundaries CI enforces.

**Architecture:** Sealed records move between a local store and the server; only
`journal` and `crypto` see plaintext. Ports are Effect
services in `packages/contracts`. The foundation (contracts, core, machine,
journal, fakes, boundary check) is already on the epic branch.

**Tech Stack:** Effect 4.2.2, TypeScript 5.9, React 19, Vite, Vitest, Playwright, Supabase,
IndexedDB, WebCrypto, Argon2id (WASM).

**Spec:** `docs/superpowers/specs/2026-12-26-local-first-e2ee-rewrite-design.md`

## Global constraints

- Do not edit `src/`, `tests/` or existing docs: another workstream owns them.
  Reading and copying from them is expected.
- Create files only in the directories your task owns. Changes to
  `packages/contracts` go in a commit of their own, explained in the pull request.
- Root config, `packages/tsconfig*.json` and `yarn.lock` are shared by all tasks.
  Edit them when your package needs it, but only add. On a `yarn.lock` conflict,
  merge the epic branch and run `yarn install` again instead of editing it.
- Never use a real Supabase project, read `.env`, or apply a migration anywhere
  but a throwaway local database. Never delete or migrate existing user data.
- Name every package `@ichinichi/<folder>`, export only `src/index.ts`, put tests
  in `test/`. `packages/boundaries/boundaries.json` lists what each may import.
- Write Effect 4 code, pinned at `effect@4.2.2`. Version 4 renamed much of version
  3, so do not write it from memory: read `node_modules/effect/AGENTS.md`, its
  `ai-docs/`, and the `.d.ts` files, and follow the style of `packages/journal`.
- Expected failures are `Schema.TaggedError` classes; decode everything from
  storage and network with `Schema`; no `as` casts on such data; no `orDie` on an
  error a user can meet.
- Flows with more than one state are machines from `@ichinichi/machine`.
- Use plain Vitest with `runTest` from `@ichinichi/testing`, not `@effect/vitest`.
- Before each pull request: `yarn typecheck`, `yarn lint`, `yarn knip`, `yarn test`.

**Running Node on the owner's machine.** `node` and `npx` run in a container that
cannot see Meridian worktrees; started there, they silently run inside a
different project. Copy the worktree (without `.git`, `node_modules`, `.env`) to
a new folder of your own under `/private/tmp`, shared with no other session, run `npx corepack yarn ...` there, and copy
`yarn.lock` back. The container may briefly see old file contents after a copy, so
compare checksums from inside it before trusting a result. `docker` works directly
from the host.

## Review focus

- Two tabs open on the same day, one of them in the background for hours.
- The browser is closed while a save or an upload is running.
- Storage is full, or IndexedDB is unavailable in private browsing.
- The device clock is wrong, or midnight passes while the editor is open.
- A new app version writes a format an old tab cannot read.

---

### Task 1: Crypto

**Owns:** `packages/crypto`. **Consumes:** `JournalCrypto`, `Envelope`,
`SyncPermit`, `RESET_WARNING` from `@ichinichi/contracts`.

**Produces:**

```ts
deriveFromPassword(email: string, password: Redacted<string>): Effect<{ loginSecret: Redacted<string>; wrappingKey: CryptoKey }>
checkPassword(password: Redacted<string>, email: string): Effect<void, PasswordTooShort | PasswordTooWeak>
createJournalKey: Effect<JournalKey>
createRecoveryKey: Effect<RecoveryKey>
parseRecoveryKey(typed: string): Effect<RecoveryKey, InvalidRecoveryKey>
wrapWithPassword(key: JournalKey, wrappingKey: CryptoKey): Effect<KeySlot>
wrapWithRecoveryKey(key: JournalKey, recovery: RecoveryKey): Effect<KeySlot>
unwrapWithPassword(slot: KeySlot, wrappingKey: CryptoKey): Effect<JournalKey, WrongSecret | NewerSlotFormat>
unwrapWithRecoveryKey(slot: KeySlot, recovery: RecoveryKey): Effect<JournalKey, WrongSecret | NewerSlotFormat>
wrapForDevice(key: JournalKey, deviceKey: CryptoKey): Effect<KeySlot>      // deviceKey is non-extractable
unwrapForDevice(slot: KeySlot, deviceKey: CryptoKey): Effect<JournalKey, WrongSecret | NewerSlotFormat>
layer(journalId: JournalId, key: JournalKey): Layer<JournalCrypto>
confirmRecoveryKey(journalId: JournalId, shown: RecoveryKey, typed: string): Effect<SyncPermit, RecoveryKeyMismatch>
```

`KeySlot` is a `Schema` so it can be stored and sent. `JournalKey` and
`RecoveryKey` print as redacted.

**Fixed values:** Argon2id 64 MiB, 3 passes, 1 lane, 32-byte output, parameters
versioned; HKDF-SHA-256 with a distinct label per key; AES-256-GCM with random
96-bit nonces; recovery key of 160 random bits in Crockford base32, grouped by
four, with a checksum; password of at least 12 characters and zxcvbn score 3.

**Tests that prove it:**
- Published Argon2id and HKDF vectors; fixed vectors for our own formats, so an
  accidental change that would lock users out fails the build.
- Opening fails as `Tampered` when any of journal id, record id, nonce,
  ciphertext or header changes, and as `UnknownKey` for another key id.
- The login secret and wrapping key differ, and neither reveals the other.
- Email case and surrounding spaces do not change the derived values; Unicode
  passwords typed in composed and decomposed form derive the same values.
- Padding hides length: texts in the same size bucket give equal lengths.
- Recovery key: every single-character typo is rejected; lower case, spaces, and
  O/0, I/L/1 confusion are accepted.
- `SyncPermit` cannot be obtained with a wrong or partial recovery key.

### Task 2: Store

**Owns:** `packages/store`. **Consumes:** `RecordStore`, `BlobStore`.

**Produces:**

```ts
layer(databaseName: string): Layer<RecordStore | BlobStore | KeyStore, StoreError>
```

`KeyStore` is a service this package defines. It keeps the device's
non-extractable `CryptoKey`, the wrapped journal key and the journal id. The
database name must not collide with any current one (`ichinichi-*`,
`dailynotes-*`), and current databases are never opened.

**Tests that prove it:**
- `describeRecordStore` from `@ichinichi/testing` passes, plus a matching
  `describeBlobStore` suite you add there.
- The same suites pass in real Chromium, Firefox and WebKit, not only in
  `fake-indexeddb`.
- Two connections to one database behave as two tabs: one of two simultaneous
  writes is `stale`, and each hears the other's changes.
- A write that has resolved is still there after the page is killed; a page of
  records and its cursor are stored together or not at all.
- Quota and unavailable-storage errors surface as `StoreError`; damaged rows are
  reported, not dropped.
- A blocked or newer database version gives an error the app can explain.

### Task 3: Sync and server

**Owns:** `packages/sync`, `packages/remote-supabase`, new files in
`supabase/migrations`. **Consumes:** `RecordStore`, `BlobStore`, `RemoteJournal`,
`SyncPermit`.

**Produces:**

```ts
syncMachine: Machine<SyncState, SyncEvent, SyncCommand>   // pure, testable without timers
SyncEngine: Context.Service<{ status: SubscriptionRef<SyncState>; syncNow: Effect<void> }>
layer(permit: SyncPermit): Layer<SyncEngine, never, RecordStore | BlobStore | RemoteJournal | SyncLock>
SyncLock: Context.Service<{ held: Effect<void, never, Scope> }>   // waits for the lock, releases with the scope
SupabaseRemote.layer(client: SupabaseClient): Layer<RemoteJournal>
```

`packages/sync` defines `SyncLock` and an in-memory layer for tests. It has no DOM
types, so the Web Locks layer belongs to `apps/web` and comes with task 5.

plus storage of key slots per journal (`journals` table) and its typed client.

**Rules:** pending blobs upload before records; one engine per browser profile at
a time, through an injected lock; retries back off with jitter and stop on
`Unauthorized`; a record that keeps failing does not hold up others. SQL: a push
function that compares and swaps, numbers changes per journal under a row lock,
runs with the caller's rights and a fixed `search_path`; row security on every
table and on the bucket; no delete grants. New tables only.

**Tests that prove it:**
- `describeRemoteJournal` passes for the Supabase adapter against a local
  database. If the full Supabase stack cannot run locally, test the SQL in plain
  Postgres with a small `auth.uid()` stand-in and say so in the pull request.
- Simulated devices with random offline periods, lost and repeated replies, and
  restarts between any two steps always converge, and every block typed survives.
  Failures print a seed that replays them.
- Concurrent pushes from separate connections: no change number is skipped by a
  reader that pulls between them.
- One user cannot read, write or detect another user's rows or blobs.
- Replace `syncOnce` in the journal tests with the real engine.

### Task 4: Web app

**Owns:** `apps/web`. **Consumes:** `Journal`, `canEdit`, `sectionTypes`,
`spawn`, and the memory fakes in tests. Until Tasks 1 and 2 merge, the composition
root takes layers for `RecordStore` and `JournalCrypto`. Never ship the
fake crypto in a build: development mode only, behind a visible banner.

**First deliverable:** `apps/web/BEHAVIOUR.md`, a checklist of what the current app
does, taken from `src/` and its tests, not from `docs/app-spec.md`. Mark what this
task covers and what is left for later.

**Then:** year calendar, day view with timestamped entries, editor, section
headers, inline images, keyboard and URL navigation (`?date=DD-MM-YYYY`,
`?year=YYYY`), intro, themes. Keep the current look; copy CSS and pure helpers
rather than importing from `src/`.

**Rules:** one `ManagedRuntime` built from layers at start-up. Machines live in
files without JSX and reach components through adapters in `src/platform/`, the
only place that imports `effect/reactivity`, `@effect/atom-react`, `useState` or
`useEffect`. Subscribe to `Journal.events`, then run `Journal.absorb` once at start-up. The save machine never has two saves of one day running, and
finishes the last one when the page is hidden. HTML is sanitised whenever it is
read. Report the size of the built bundle in the pull request.

**Tests that prove it:**
- Each machine is tested without rendering, including late and unexpected events.
- Playwright: typing survives an immediate reload; clearing a note removes its
  calendar mark; `+section` works in a day's first entry; editing text keeps
  weather; a remote change arriving mid-typing keeps the caret and both texts;
  midnight passing closes and opens the right days.
- Hostile HTML in a stored note does not run.
- Playwright for `apps/web` runs in CI on pull requests to any branch.

---

## Second wave

Each task owns its folders alone. The app shell from Task 4 offers slots (header
actions, settings sections, calendar cell marks, day view extras, overlays); a
feature joins by exporting from its `index.ts` and adding one line to the slot
list. If a slot is missing, add it in a commit of its own. A feature never edits
another feature. Match the look and behaviour of the same feature in `src/`.

### Task 5: Account and sync

**Owns:** `apps/web/src/features/account`, `apps/web/src/platform/webLocks.ts`.
Needs 1, 3 and 4.

Sign-up, sign-in, sign-out, enrollment with recovery key confirmation, unlocking
an account's journal on a new device, forgotten password, sync indicator.

- The app works fully without an account, and with no Supabase settings it hides
  sync instead of failing.
- `RESET_WARNING` is shown before the recovery key is confirmed and on the reset
  screen. Sync cannot start before confirmation, also after a reload halfway.
- Signing out never deletes unsynced writing silently.
- Signing in on a device that already has notes merges both journals or asks;
  it never discards one.
- No request contains the password, the recovery key, note text or a date.

### Task 6: Import of existing journals

**Owns:** `packages/legacy-import`, `apps/web/src/features/import`. Needs 1 and 2;
its screen needs 4.

Reads old local databases and old cloud rows, and writes them through `Journal`.

- Strictly read-only towards old databases, tables and buckets. A test fails if a
  write, delete or version upgrade is attempted.
- Fixtures only. Never run it against real data.
- Reads everything back, compares, and lists every note or image that failed. A
  second run adds nothing.
- Covers the old formats that `src/storage` can read, wrong keys, damaged rows,
  weather and images.

### Task 7: Search, habits, activity tags

**Owns:** `apps/web/src/features/{search,habits,autotags}`. Needs 4.

- Search text and tag filters, snippets and keyboard use as in the current app.
- Pinned habits, streaks and calendar dots come from section types.
- Activity tags keep the model, its pinned revision and the opt-in. Their cache is
  derived from notes, so it is stored encrypted or not at all.

### Task 8: Weather, settings, export

**Owns:** `apps/web/src/features/{weather,settings,export}`. Needs 4.

- Weather is saved with a note and is never erased by a text edit. Location is
  used only after the user agrees.
- Settings sidebar with the current options, theme and export formats.

### Task 9: Whole-app tests, desktop shell, status

**Owns:** `apps/web/e2e`, `STATUS.md`. Needs the rest.

- Two browser profiles syncing against a throwaway local Supabase.
- A captured-traffic test for the privacy claims.
- Bug cases handed over by the stream that repairs the current app.
- Tauri builds from `apps/web` only behind a separate config; the current shell
  keeps working.
- `STATUS.md`: what works, what is missing, how to try it.

Cutover, deployment and production migrations are not part of any task.
