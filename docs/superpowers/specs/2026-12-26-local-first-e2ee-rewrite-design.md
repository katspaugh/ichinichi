# Ichinichi rewrite: local-first, end-to-end encrypted

Status: **approved for building on 2026-12-26** by the author, under the owner's
overnight delegation. The owner has not read it yet. Choices and ways to undo
them are in `docs/rewrite/DECISIONS.md`.

## Why

The owner asked for a complete rewrite with clean, enforced module boundaries,
true end-to-end encryption, local-first storage with optional cloud sync, and
better tests and correctness.

What is wrong today (main at `3ee27f3`):

- The sign-in password goes to Supabase Auth and also derives the key that
  wraps the journal key. Whoever controls the server can read notes.
- The server sees note dates, image names, types, dimensions, and a SHA-256 of
  each plaintext image.
- Note ciphertext is not bound to its date, so rows can be swapped unnoticed.
- Notes are stored unencrypted in IndexedDB.
- When two devices edit one day, RxDB's default conflict rule keeps the server
  version and drops the local edit.
- Rows that cannot be decrypted are skipped and not retried.

## Goals

1. The server can never read a note, its date, or image metadata.
2. The app is fully usable with no account and no network.
3. No edit is ever dropped silently.
4. Module boundaries are checked by CI, not by convention.
5. Existing journals can move over without loss.

**Non-goals:** a visual redesign, sharing or collaboration, server-side search,
native mobile apps.

**Anti-goals:** a sync that loses text, a recovery story the user discovers too
late, two half-finished apps living side by side for months.

## Approaches

**Password model.** Picked: one password plus a recovery key. The password
never leaves the device; a login secret and a wrapping key are derived from it.
Rejected: a separate journal passphrase (two secrets, forgotten passphrase loses
the cloud copy) and a random key only (safest, but awkward on every new device).

**Code strategy.** Picked: new workspaces in this repository, beside the current
`src/`, replacing it in one cutover. Rejected: rewriting `src/` in place, which
collides with the ongoing repairs there, and a new repository, which loses the
test fixtures and history.

**Sync model.** Picked: opaque encrypted records with compare-and-swap, merged
on the device. Rejected: keeping RxDB replication, which needs plaintext in the
sync layer, and a CRDT library, whose size and history growth are not justified
for one author with a few devices.

## Split with the "Revamp Ichinichi codebase architecture" workstream

| Area | Owner |
|------|-------|
| `src/`, `tests/`, existing docs, bug fixes in the current app | Revamp stream (PRs #86, #87, #88 and follow-ups) |
| `packages/`, `apps/`, new Supabase migrations | This epic |
| Root config (`package.json`, `yarn.lock`, `tsconfig`, ESLint, Vitest, Knip, CI) | Shared; this epic makes additive edits only |

Reused from that stream: the CI repair (#86, merged into the epic branch at
`268d2c4` while still open against `main`; a squash merge may need a conflict
fix), and its bug findings as required
test cases: weather survives text edits, clearing a note removes its calendar
mark, `+section` works in a day's first entry, undecryptable records are retried.
Its planned `useNoteRepository` split should be dropped, since the rewrite
replaces that hook. This epic does not edit `src/` before cutover.

## Modules

```
contracts        ids, envelopes, errors, service ports
core             days, edit rules, note doc, merge, versions
machine          state machine type and its Effect interpreter
journal          read, write, merge, index          -> contracts, core
crypto           KDF, key slots, seal/open          -> contracts
store            IndexedDB RecordStore, BlobStore   -> contracts
sync             push/pull engine                   -> contracts, machine
remote-supabase  RemoteJournal adapter              -> contracts
legacy-import    old data to new journal            -> contracts, core, journal, crypto
apps/web         React features, composition root   -> everything
testing          fakes and contract suites, for tests only
```

- `sync` and `store` never depend on `crypto` or `core`: they cannot see
  plaintext by construction.
- `contracts`, `core`, `machine`, `journal` and `sync` compile without DOM types.
  Time, randomness and network arrive as services.
- `packages/boundaries/boundaries.json` is the single list of allowed
  dependencies. A test fails on an undeclared dependency, a deep import, a
  relative path out of a package, or an import of `testing` outside tests.
- In the web app, code outside `src/features/<name>/` may import only that
  feature's index. The same test checks this.

## Effect 4

The owner chose Effect 4 over ccc.ts on 2026-12-26. Version 4.2.2 is pinned
exactly, in every package.

- Ports are `Context.Service` classes and implementations are `Layer`s. The web
  app builds one `ManagedRuntime` from the live layers.
- Expected failures are `Schema.TaggedError` classes in the error channel.
- All data from storage, network and decryption is decoded with `Schema`.
- Change notifications are `Stream`s; background work lives in a `Scope`.
- `core` stays plain synchronous functions wherever nothing can fail.
- React binds through `effect/reactivity` and `@effect/atom-react`. Effect marks
  both unstable, meaning a minor release may break them, so only
  `apps/web/src/platform/` imports them.
- Tests use plain Vitest. `@effect/vitest` 4.2 needs Vitest 5, and that upgrade
  would touch the current app's tests.

Not adopted: Effect's SQL, RPC, HTTP and event log modules. They assume a server
we do not run, or one that can read the data.

## State machines

Behaviour lives in explicit state machines, not in scattered React state (owner's
request, 2026-12-26). This covers app start-up, unlock, note editing and saving,
sync, sync enrollment, sign-in, password reset, import and image upload.

Effect 4 has no state machine module, so `packages/machine` provides one in about
fifty lines. A machine is a pure function from state and event to the next state
and a list of commands. `spawn` runs it: events are handled one at a time, and
commands are Effects whose result comes back as an event.

- Changing state does not cancel a running command, so typing never cancels a
  save. A command is replaced only by another with the same key, as for a timer.
- A crashing command always becomes an event, so no state can wait forever.
- ESLint rejects `useState`, `useReducer` and `useEffect` in the web app outside
  `src/platform/`, which holds thin adapters over browser and Atom APIs.

## Data model

A record is `{ recordId, seq, envelope }`. `seq` is assigned by the server.

- `recordId = HMAC(idKey, "note:" + day)`. Two devices writing the same day meet
  on the same record, and the server learns no date.
- The envelope is AES-256-GCM. Additional data binds format version, journal id,
  record id and key id. Plaintext is padded to size buckets.
- A note document holds `day`, `version`, `blocks` (top-level HTML nodes),
  `weather` and `updatedAt`. `version` counts the writes it includes, per writer.
  It is sealed, so a device can prove whether one version really follows another.
  Each app run is a new writer, so a copied browser profile cannot reuse counts.
- Deleting a note writes a document with no blocks. A record missing on the
  server is an error to report, never a deletion.
- Image bytes are sealed blobs under random ids. Name, type and size live in the
  note's ciphertext.

The server still learns: account email, number of records, padded sizes, and when
syncs happen. A malicious server can withhold updates. A device detects a
rollback of anything it has already seen; a brand-new device cannot.

## Never losing an edit

Each local record keeps three things: `local` (what the user sees), `base` (last
version the server confirmed) and `incoming` (a server version not yet absorbed).

1. Pull writes only to `incoming`, and commits a page together with its cursor.
2. The journal opens `incoming`, merges it with `local` against `base`, and saves
   the result. If it cannot be opened, it stays put and is retried.
3. Push sends `local` with the `seq` of `base`. If the server has moved on it
   answers with the current version, which becomes `incoming`.
4. Until a push has a known outcome it is resent unchanged, so a lost reply is
   recognised by its identical envelope instead of being merged with later typing.
5. Editor saves say which version they started from, so a second tab or a sync
   arriving mid-edit goes through the same merge.

The merge uses `base` only if the other version demonstrably includes it. A server
that shows devices different histories could otherwise make missing text look
deleted. Without that proof nothing counts as a deletion, and both sides stay.

Entries are matched by the time in their rule first, so text never moves to another
entry. An entry that one side deleted and the other wrote in stays whole.

Within an entry the merge is three-way over blocks. Changes on one side win; if both sides
changed the same place, **both versions are kept** and the UI says so. An edit
beats a deletion. The tested property: a block that is not in `base` but is in
either side is always in the result.

## Keys and passwords

```
password + salt --Argon2id--> master --HKDF--> login secret (sent to server)
                                      \-HKDF-> password wrapping key
recovery key ---------------------------HKDF-> recovery wrapping key
random 256-bit journal key --HKDF--> note key, id key, blob key
```

- Argon2id with 64 MiB, 3 passes, 1 lane. Parameters are versioned. The salt is
  derived from the normalised email, so sign-in needs no prior lookup; changing
  the email therefore re-derives both values.
- Passwords need at least 12 characters and a zxcvbn score of 3 or more. A
  server that ignores its own rules can still try to guess a weak password
  offline; Argon2id and this minimum are what limit that.
- The recovery key is 160 random bits, shown as grouped base32 with a checksum.
- The journal key is stored on the server only in wrapped form: one slot for the
  password, one for the recovery key.
- On the device the journal key is wrapped by a non-extractable WebCrypto key.
  This protects copied files, not an unlocked browser profile.

**Turning sync on** is a fixed sequence: choose a password that passes the
check, see the recovery key, save it, type it back, then sync starts. The
sync engine takes a `SyncPermit` that only the confirmation step can create.
Required wording, before confirmation and on the reset screen:

> Resetting your password by email does not restore your notes. Only your
> recovery key or a device that is already signed in can do that.

**Forgotten password.** Email reset restores the account. The journal then opens
with the recovery key or on a device that is still signed in, and the password
slot is written again. With neither, the cloud copy cannot be read; the app says
so and offers a new journal without deleting the old one.

## Moving existing journals

The server has already received current passwords, so rewrapping the old key would
leave it readable. Import therefore:

1. Signs in the old way once, reads old rows, and decrypts them on the device.
2. Requires a **new** password and creates a **new** journal key.
3. Re-encrypts every note and image into new tables under new record ids.
4. Reads everything back, compares it with the source, and reports any mismatch.
5. Leaves old tables, keys, buckets and local databases untouched.

Anyone who captured an old password can still read the old rows until they are
deleted. **Deleting old data, applying migrations to production, and replacing
an account's login password (which locks out the old app) each need the owner's
explicit go-ahead.** Until then import is developed only against a local
Supabase and fixtures.

## Server

New tables only: `journals`, `journal_records`, plus a new private bucket. Row
level security limits rows to their owner. One function performs the
compare-and-swap push and takes a per-journal change number under a row lock, so
a pull cursor cannot skip a concurrent write.

## Testing

- **State machines:** transitions tested without rendering, including events that
  arrive late or in an unexpected state.
- **Core and journal:** unit tests and generated-case tests for the merge.
- **Contracts:** one shared suite per port, run against the fake and the real
  implementation.
- **Sync:** simulated devices with offline periods, lost replies, reordering and
  repeated delivery, checked for convergence and no lost blocks.
- **Crypto:** published vectors for primitives, fixed vectors for our formats,
  and tamper tests for every bound field.
- **Privacy:** a test inspects everything sent to the fake server for note text,
  dates, file names and the password.
- **Database:** SQL tests for row security and concurrent pushes, on a local
  Supabase.
- **End to end:** Playwright with two browser profiles against a local Supabase.

## Order of work

1. On the epic branch: skeleton, boundaries, contracts, fakes, core, journal.
2. In parallel sub-streams: crypto; store; sync and Supabase; web app.
3. Enrollment UI and import of existing journals.
4. Weather, habits, search, auto-tags, Tauri.
5. End-to-end tests, then a cutover the owner approves.

The current UI is the reference for behaviour. `docs/app-spec.md` and
`docs/data-flow.md` describe an older engine and are not a specification, so the
web stream first writes a behaviour list from the code and its tests.

## Reserved for the owner

- Merging into `main`, deploying, and applying migrations to production.
- When to cut over, and when old server data may be deleted.
- Changing the password model (decisions 3 to 6), best done before anyone enrols.
