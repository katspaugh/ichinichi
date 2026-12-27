# Decisions

On 2026-12-26 the owner delegated design approval for the night. Each entry says
what was chosen, why, and how to undo it. Nothing here has touched `main`,
production, or stored notes, so dropping the epic branch undoes everything.

| # | Decision | Why | How to undo |
|---|----------|-----|-------------|
| 1 | Effect 4.2.2, pinned exactly. **Chosen by the owner.** | | Replace the services in `packages/contracts`; `packages/core` is mostly plain functions |
| 2 | State machines instead of scattered React state. **Asked for by the owner.** Effect has no module for this, so `packages/machine` is ours | Changing state never cancels a save | Machines are plain functions; another runner can replace `spawn` |
| 3 | One password for sign-in and encryption, plus a recovery key | A second password is easily forgotten, and losing it loses the cloud copy | Change the key slots in `packages/crypto`. Easy before anyone enrols; afterwards slots must be rewrapped |
| 4 | An email password reset does not restore notes | Anything that did would let the server read them | None without giving up end-to-end encryption |
| 5 | Argon2id, 64 MiB, 3 passes; passwords of 12+ characters with a zxcvbn score of 3+ | Limits offline guessing by whoever holds the server | Add a version 2 beside version 1; sign-in then tries the newest first |
| 6 | Sync stays off until the user types back the whole recovery key | A key nobody saved is no recovery | Create the `SyncPermit` elsewhere |
| 7 | Encrypted records with compare-and-swap, merged on the device. No RxDB, no CRDT | The sync layer never needs plaintext | Replace `packages/sync` and `packages/store` behind their contracts |
| 8 | Two edits to one paragraph keep both versions | Repeated text can be deleted; lost text cannot be restored | `packages/core/src/merge.ts` |
| 9 | Journals move by copying into a new journal with a new key. The old data stays | The server has already seen the old password | Keep using the old app; its data is untouched |
| 10 | New code lives in `packages/` and `apps/web`; `src/` is not edited | Bug fixes on the current app continue there | Delete the two folders |
| 11 | The epic branch keeps the name `meridian/8d2d685fcbf4` instead of `rewrite/effect` | Four sub-streams were already targeting it | Rename it once they are merged |
| 12 | The new app uses its own database names and new server tables | It cannot collide with existing notes | Delete the new databases and tables |
| 13 | A deleted note keeps its last text, encrypted, so it can be restored | The current app has a Restore button | Drop `removed` from `packages/core/src/note.ts` |
| 14 | Text that is not stored yet when a page closes goes to `localStorage`, encrypted, until the next start stores it. The plan said that note text never goes there | IndexedDB and Web Crypto are asynchronous, so a page that closes loses what it was just storing. Each page has a random key, sealed with the journal key, and encrypts with XChaCha20-Poly1305 from `@noble/ciphers` | Delete `apps/web/src/features/editor/lastWords.ts` and let `Editors` ask before closing instead. Phones do not ask, so they would lose the last letters |
| 15 | The new app's `Permissions-Policy` allows `geolocation=(self)`. The current app sends `geolocation=()` | With `()` the browser refuses without asking, so "Use current location" can never work. `(self)` only lets the app's own page ask, after the user presses that button, and the user still has to agree | Put `geolocation=()` back in `apps/web/public/_headers` and remove the button in `apps/web/src/features/weather/Weather.tsx` |
| 21 | A day whose note was deleted stays open for writing. As long as it is blank, also today, it says "This note was deleted" with a Restore button. New text then replaces the deleted text for good. The current app locks such a day until the note is restored | In the new app every cleared note counts as deleted, so a lock would shut out somebody who only wants to begin again. Restoring while there is new text already keeps both | Lock the day in `modeOf` in `apps/web/src/features/editor/machine.ts` while `Journal.removed` has a text. To drop the offer, remove `deleted` from `apps/web/src/app/features.ts` |
