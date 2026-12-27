# How existing accounts move to the new app

A recommendation. **The owner decides, and the epic is not merged into `main` before
that.** Nothing described here has been done: no server was changed and no data moved.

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
| What the user does | Signs up again with the same address and a new password, then brings the notes over with the old password | Signs in as before | Opens a link and sets a new password |
| Is the raw password sent? | Only to the old project, once, to read the old notes | Also to the project of the new app | Only to read the old notes, and before the reset |
| The current app afterwards | Works as before | Locked out, account by account | Locked out, account by account |
| Way back | Put the old build back | Each user resets the password (see below) | The same as B |
| Still to build | An offer to bring notes over at the first start | The switch, and an import that runs before it | An import that runs before the reset |
| Costs the owner | A second project with its email settings | Nothing | Nothing |

In B and C, going back is not only a reset. In the current app the old notes then open only
if the user chooses the same old password again, or on a device that still has the key
(`unlockCloudVault` in `src/services/vaultService.ts`; read in the code, not tried).

## Recommendation: A

It is the only option in which nothing that works today changes, so a mistake costs a new
deployment and not somebody's notes. Most of it exists: the import signs in to the old
project, and `readOnlyFetch` in `packages/legacy-import/src/cloud.ts` refuses every request
there that is neither that sign-in nor a read.

Steps, each only after the owner's word:

1. Create the second project. Apply `supabase/migrations/20261226_encrypted_journals.sql`,
   and set up sign-up emails and the addresses that their links may lead to. So far the
   migration was only applied after the older ones, so try it alone on a local Supabase first.
2. Put a trial build on another address, with `VITE_SUPABASE_URL` and
   `VITE_SUPABASE_PUB_KEY` of the new project and `VITE_OLD_SUPABASE_URL` and
   `VITE_OLD_SUPABASE_PUB_KEY` of the current one. Move one account and compare its notes. So far the import from an
   account was only tried against a stand-in for the server.
3. Build the offer at the first start. **Without it, people would open an empty journal:**
   today the import is only in the settings.
4. Replace the app **at the same address**. A browser keeps notes for each address, so
   elsewhere the new app cannot find notes that were written without an account. Try
   beforehand that an installed copy of the current app updates, and that it can go back.

## What happens to the old data

It stays where it is, on the server and on the devices. The import copies and then compares.
It can run again, and adds what is missing, for example from a device that still had the
current app. Until the old rows are deleted, whoever knows an old password can read them.
Deleting them is a later decision of its own.

## Going back

Put the old build back at the address. Accounts, notes and databases of the current app are
as they were. Only its stored location is now rounded to about 10 km. Notes written in the new app meanwhile stay in its own databases and project.
The current app cannot read them, so export them as Markdown first.
