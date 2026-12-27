# How existing accounts move to the new app

**The owner chose A on 27 December 2026**, created the second project and released the new
app the same day. "The current app" below is the one from before that day, in `src`.

## The problem

The current app sends the password itself to Supabase. The new one sends a secret derived
from it, so that the server never learns what opens the notes. To one Supabase project
these are two different passwords. An account of the current app therefore cannot sign in
to the new one, and a password set in the new app no longer works in the current one.

The server has also seen every current password, so the old keys must not be reused. Notes
have to be encrypted again with a new key, whichever way accounts move.

## Options

| | A. A project of its own | B. Same project, switched at the first sign-in | C. Same project, reset by email |
|---|---|---|---|
| What the user does | Signs in as before, chooses a new password and keeps a recovery key. The notes come along by themselves | Signs in as before | Opens a link and sets a new password |
| Is the raw password sent? | Only to the old project, once, to read the old notes | Also to the project of the new app | Only to read the old notes, and before the reset |
| The current app afterwards | Works as before | Locked out, account by account | Locked out, account by account |
| Way back | Put the old build back | Each user resets the password (see below) | The same as B |
| Still to build | Nothing | The switch, and an import that runs before it | An import that runs before the reset |
| Costs the owner | A second project with its email settings | Nothing | Nothing |

In B and C, going back is not only a reset. In the current app the old notes then open only
if the user chooses the same old password again, or on a device that still has the key
(`unlockCloudVault` in `src/services/vaultService.ts`; read in the code, not tried).

## Chosen: A

It is the only option in which nothing that works today changes, so a mistake costs a new
deployment and not somebody's notes. Most of it exists: the import signs in to the old
project by itself at the first sign-in (decision 24), and `readOnlyFetch` in
`packages/legacy-import/src/cloud.ts` refuses every request there that is neither that
sign-in nor a read.

Steps, each only after the owner's word:

1. Create the second project. Apply `supabase/migrations/20261226_encrypted_journals.sql`,
   and set up sign-up emails and the addresses that their links may lead to. The migration
   needs none of the older ones: applied alone to an empty local Supabase, the tests of
   `packages/remote-supabase` and those with two devices pass. The former also pass without
   automatic grants on new tables, as the second project is set up. Until it has an email
   server of its own (SMTP), Supabase only writes to members of the project's team, and
   twice an hour at most.
   Done on 27 December 2026: the project and the migration, which its history lists as
   `20261227073255`. Do not run `supabase db push` there: it would apply this one again,
   and those of the current app. Links in emails may lead to `http://127.0.0.1:5174/`
   and `http://127.0.0.1:8083/`; the address of a trial build must be added. The owner
   switched off "Confirm email", so signing up needs no email. Left: SMTP, without which
   "Forgot password?" reaches nobody outside the team. Decide about "Confirm email" again
   before others use the app: without it, anybody can sign up with somebody else's address.
   The owner of the address is then told that the account has moved already, and only a
   password reset by email helps.
2. Done: the owner moved an account in a trial build. Notes of 11 days in June could not be
   read. The current app did not show them either, and no device had them. Their encrypted
   rows are still on the old server. Do not delete them.
3. Done: rehearsed at one address, in Chromium and Firefox. The current app offers the update,
   the new one offers to copy its notes, and after going back the current app has them still.
4. The app is replaced **at the same address**, because a browser keeps notes for each address.
   `yarn build` makes the new app, with settings that are fixed in `scripts/build-release.mjs`.
   `CHANGEOVER` in `apps/web/src/ui/changeover.ts` is the day of the release.

## What happens to the old data

It stays where it is, on the server and on the devices. The import copies and then compares.
It can run again, and adds what is missing, for example from a device that still had the
current app. Until the old rows are deleted, whoever knows an old password can read them.
Deleting them is a later decision of its own.

## Going back

Put the old build back at the address: roll back to the deployment before the release in
Cloudflare Pages, or let `build` in `package.json` do what `build:previous` does. Accounts, notes and databases of the current app are
as they were. Only its stored location is now rounded to about 10 km. Notes written in the
new app meanwhile stay in its own databases and project. The current app cannot read them,
so export them as Markdown first.
