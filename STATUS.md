# Status of the rewrite

State of the epic branch (draft PR #93), updated after each merge. Nothing here has
touched `main`, production or stored notes. What was decided, and how to undo it, is
in [docs/rewrite/DECISIONS.md](docs/rewrite/DECISIONS.md). The complete list of
behaviour is in [apps/web/BEHAVIOUR.md](apps/web/BEHAVIOUR.md).

## Read this first

- **Do not connect the new app to the production Supabase project yet.** The current
  app signs in with the password itself, the new one with a secret derived from it. An
  existing account therefore cannot sign in to the new app, and "Forgot password?"
  there would lock it out of the current app. You chose a Supabase project of its own for
  the new app. What is left to do: [docs/rewrite/ACCOUNTS.md](docs/rewrite/ACCOUNTS.md).
- **The password model needs your confirmation** (decisions 3 to 6): one password for
  sign-in and encryption, plus a recovery key. It was chosen during the night.
- **The privacy text in the settings is new** and needs your approval
  (`apps/web/src/features/settings/PageDialog.tsx`).
- The migration `supabase/migrations/20261226_encrypted_journals.sql` is applied to the new
  app's project and nowhere else. The project of the current app was not touched.

## Try it

```sh
yarn install
yarn workspace @ichinichi/web dev      # http://127.0.0.1:5174
```

The built app, which also works offline:

```sh
yarn workspace @ichinichi/web build && yarn workspace @ichinichi/web preview   # http://127.0.0.1:5175
```

If `yarn` is not there, write `npx corepack yarn` instead. If `node` runs in a container,
the browser only reaches ports that the container opens, and only if the server listens on
all of its addresses. With a container that opens port 8083, for example:

```sh
npx corepack yarn workspace @ichinichi/web dev --host 0.0.0.0 --port 8083      # http://127.0.0.1:8083
npx corepack yarn workspace @ichinichi/web preview --host 0.0.0.0 --port 8083  # the built app
```

Do this only if the container opens the port for this computer alone.

It keeps its notes in databases of its own, so notes of the current app are neither
shown nor changed.

To see the offer to copy old notes here, where the current app never ran, close the
introduction, enter this in the browser's console and load the page again:

```js
localStorage.setItem("dailynote_unsaved_edit_v1_ichinichi-local_01-03-2026_tab",
  JSON.stringify({ date: "01-03-2026", content: "<p>An old note</p>", base: "" }))
```

**Only try it with notes you can lose for now.** Notes written in a build from before
accounts were added stay in the browser's database `sealed-journal/local`, but are no
longer shown.

Without a server in the build settings, nothing about accounts is shown. To try accounts
and sync with a throwaway Supabase on this computer (needs Docker):

```sh
packages/remote-supabase/scripts/local-supabase.sh start     # prints an address and a key
VITE_SUPABASE_URL=<address> VITE_SUPABASE_PUB_KEY=<key> yarn workspace @ichinichi/web dev
```

On a Mac where `node` runs in a Linux container, `yarn install` brings the Supabase
program for Linux, which the Mac cannot start. Take the one for the Mac, in the version of
`yarn.lock`, and name it in `SUPABASE_CLI` for `start` and `stop`:

```sh
mkdir -p ~/supabase-cli && cd ~/supabase-cli
curl -fsSLO https://github.com/supabase/cli/releases/download/v2.78.1/supabase_darwin_arm64.tar.gz
curl -fsSL https://github.com/supabase/cli/releases/download/v2.78.1/supabase_2.78.1_checksums.txt \
  | grep supabase_darwin_arm64.tar.gz | shasum -a 256 -c
tar xzf supabase_darwin_arm64.tar.gz supabase
# then in the repository
SUPABASE_CLI=~/supabase-cli/supabase packages/remote-supabase/scripts/local-supabase.sh start
```

Variables before a command may not reach a `node` in a container. They can also stand in
`apps/web/.env.local`, one in each line, which git ignores.

`local-supabase.sh stop` deletes it with all its data. Two browser profiles then act as
two devices. Use the dev server: the security policy of the built app only allows
`*.supabase.co`.

## What works

- Writing and editing the entries of a day, with formats, undo and clean pasting.
- Year, month and day views, in the look of the current app, light and dark. Both were
  compared in pictures, at the sizes of a computer and a phone.
- Notes are encrypted before they are stored on the device.
- Text that was not stored yet when a page closes is kept and stored at the next start.
- Today's weather, saved once with the note, with settings for place and unit.
- Section headers (`+name` and Enter), links with icons, code and strikethrough by key.
- An optional account: sign-up with a recovery key, sign-in on another device, password
  reset and change, and sync in both directions. Text, dates, passwords and the recovery
  key never leave the device readable. Two devices were tested with a real local
  Supabase: live edits, edits made offline on both, deleting, and images.
- Search over all notes and by section type (Cmd/Ctrl+K), and pinned habits with streaks
  and dots in the calendar. The list of habits is stored encrypted.
- Activity tags: a model on the device finds activities in notes, and they count as
  section types. Off until you agree in the settings; then about 90 MB are downloaded from
  Hugging Face. No text leaves the device.
- Images in notes, by button, pasting or dropping. They are stored and sent encrypted, and
  appear on other devices. Big ones are made smaller. A file that cannot be added is named
  with the reason.
- Restore for a deleted note, also from another device of the account.
- A preview of the calendar and a note in the introduction and in "About".
- On touch screens, pulling past the top or bottom of a day leads to the next note, and
  the app stays above the iPhone keyboard (not yet tried on a real iPhone).
- Copying the notes of the current app that are stored in the same browser: settings,
  "Copy notes from the old app". It only reads the old data, can be repeated without
  adding anything twice, and lists what it could not read.
- Where the current app was used, the first start offers this by itself, after the
  introduction. If an account was used, the offer leads to the sign-in. "Not now" and a
  finished copy are remembered.
- An account of the current app moves at its first sign-in: enter the same email and
  password, choose a new password, keep the recovery key, and the notes are copied. The
  old account is only read.
- Export of notes and images as Markdown. It lists what it could not read.
- Several tabs at once, use without a connection, and an offer to update.
- The browser tests run in Chromium, Firefox and WebKit, the engine of Safari. What they
  cannot do in WebKit is listed under "To try by hand".

## Known gaps

Sync:

- If the server is restored from a backup, notes it lost are kept on the device, but not
  sent again by themselves.
- A note may arrive on another device before an image that the server refused.
- Only tested against a local Supabase, not a hosted one.
- Pinned habits are not synced. They come along when a device joins an account, and each
  device then has a list of its own.
- Two existing migrations share the version `20260306`, so the Supabase CLI refuses them.
  The tests number copies of them instead.

Privacy:

- The address names the open day (`?date=`), as in the current app. When a page is loaded
  from the host of the app and not from the offline copy, the host sees that day. Nothing
  else that the app loads or sends names it.
- The current app keeps the names of pinned habits readable in the browser
  (`dailynote_pinned_habits_v1`). The new app copies that list, encrypted, but leaves the
  old one, because the current app still uses it. Delete it when that app is retired.
- Signing out keeps the notes and their key in the browser, so it does not protect them
  from somebody who uses the same browser profile.
- The consent to activity tags is shared with the current app: if you agreed there, they
  are on here as well at the same web address. Switching them off keeps the encrypted
  results on the device.

Elsewhere:

- Restore brings back a note that was deleted letter by letter only if there was no pause
  of more than a minute and the app stayed open. Otherwise it brings back what was left
  then. New text on the day replaces the deleted note.
- The import finds notes only at the web address where they were written, so on
  `127.0.0.1` it finds none of yours. Copying from the old account on the server is
  switched off unless a build names that server, and was only tried with made-up notes on
  a local Supabase. Only such a build can move accounts at the sign-in.
- Served from the web address of the current app, the new app replaces the exact location
  that the current app stored with one rounded to about 10 km. Notes are not touched.
- If a damaged row held an edit that was not synced, only the log says so.
- The desktop shell compiles (`yarn tauri:rewrite:build`), but nobody has opened it yet.
- In Firefox, text from an input method can get a format that was just switched off, if
  another one was switched on at once.
- In WebKit, the formats get mixed up when underline is switched off inside struck text.
- In WebKit, undo and redo take bigger steps than elsewhere. Undoing a link on a new line
  can take back the text with it, and redo in a new note adds an empty line.
- Sharing pictures to the installed app is missing. Debug mode is not planned.

## To try by hand

The tests use Playwright's WebKit on Linux, which is not the same as Safari.

- In Safari: open the app without a connection and write a note. Copy old notes with
  images. Paste formatted text from another program. Drag a picture to another line.
  Agree to activity tags and look at the result. Write with an input method, for example
  Japanese.
- On an iPhone: write near the end of a long note with the keyboard open, zoom, and pull
  to the note before or after.
- In Firefox: sign in or out in a second tab while an image is being stored in the first,
  and choose to stay when the browser asks. The first tab should load again by itself.

## Found in the current app, not changed

- `public/_headers` turns geolocation off, so "Use current location" is probably always
  refused on the web.
- The address of the open day goes to the app's own host with every file it loads
  (`Referrer-Policy`).
- With the month hidden, the date covers part of the app's name on a window 1280 pixels
  wide. The new app has the same styles, so it does this as well.
