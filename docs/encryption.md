# Encryption

How notes are protected, who holds which key, and what the server can see. This is about the
app in `apps/web`. The app from before December 27, 2026 worked differently: see
[previous/key-derivation.md](previous/key-derivation.md).

## In short

- Each journal has one random 256-bit **journal key**. Everything in the journal is
  encrypted with keys derived from it, on the device too, not only on the server.
- The journal key is never stored as it is. It is wrapped (encrypted) up to three times: by a
  **device key**, by the **password**, and by the **recovery key**. Any one of them opens it.
- The password never leaves the device (an account from before December 27, 2026 is the one
  exception, see below). The server gets a **login secret** derived from it,
  which cannot open the notes.

```text
password --Argon2id--> master --HKDF--> login secret          sent to the server to sign in
                              --HKDF--> wrapping key ----+
recovery key ------------------HKDF--> wrapping key ----+--> each wraps the journal key
device key (cannot be read out, stays in this browser) -+

journal key --HKDF--> note key    notes, their dates and weather
            --HKDF--> blob key    images
            --HKDF--> id key      record ids (HMAC of the date)
            --HKDF--> key id      says which key a record needs
```

## The keys

| Key | Made from | Where it is kept |
| --- | --- | --- |
| Journal key | 32 random bytes | Only wrapped, never as it is |
| Device key | Random AES-256 key, not exportable | IndexedDB of this browser |
| Password wrapping key | Password and email address, with Argon2id | Nowhere. It is derived when the password is typed |
| Recovery key | 160 random bits, shown as 36 characters | Only with the user |
| Login secret | The same Argon2id result, another HKDF label | Sent to Supabase Auth in place of the password |

The wrapped copies are called slots. The device slot stays in the browser. The password slot
and the recovery slot are in the table `journals` on the server.

Argon2id runs with 64 MiB of memory, 3 passes and 1 lane. Its salt is the SHA-256 hash of a
label and the email address. Encryption is AES-256-GCM with a random nonce. The id of the
journal, the id of the record and the id of the key are authenticated with each record, so the
server cannot swap records without being noticed.

## What happens when

**Without an account.** The first start makes a journal key and a device key. The app opens by
itself, without a password. Nothing is sent.

**Signing up.** The journal on screen keeps its key. The app shows a recovery key and asks to
type it back. Only then does it send the two slots and start to sync.

**Signing in on another device.** The password is turned into the login secret and the wrapping
key. The first gets the password slot from the server, the second opens it. The device then
wraps the journal key with a device key of its own, and needs no password at the next start.

**Changing the password.** The journal key is wrapped again. Notes are not encrypted again.

**Forgotten password.** An email link sets a new password, but that cannot open the notes. The
recovery key can, and so can the earlier password. A device that still has the journal
key needs neither.

**Lost password and recovery key.** Nobody can open the notes on the server. A device where the
journal is still open has them, and can export them.

**Signing out.** The notes are no longer shown, but stay on the device, encrypted, together
with their device key. To remove them, clear the data of the browser.

## What the server can see

- the email address, and when somebody signs in;
- how many records and images there are, and when each of them changes;
- roughly how large they are. Text is padded to a power of two, at least 1 KiB, and images by
  up to 12 %.

It cannot see text, dates, weather, images, the password, the recovery key or the journal key.
A record id is the same for the same day, so the server can tell that one record changed often,
but not which day it is.

## What it does not protect from

- **Somebody who uses your unlocked browser profile.** The device key opens the journal without
  a password. The browser keeps that key next to the notes, and only stops scripts from
  reading it out.
- **A changed app.** Like every web app, it is loaded from a server. Whoever controls that could
  deliver code that reads the notes.
- **A weak password.** Somebody with a copy of the server's data could try passwords. That is why
  new ones need 12 characters and are checked for being easy to guess, and why Argon2id is slow.
- **Settings.** Theme, weather place and similar settings are stored readable in the browser.
  Pinned habits and text that is not stored yet are encrypted there.
- **The address of a page.** It names the open day (`?date=`), so the host of the app sees it when
  the page is loaded from there.

## Accounts from before December 27, 2026

The previous server was sent every password, so its keys are not used again. At the first
sign-in the app sends the old password to the previous server once more, reads the old notes, asks for a new password, and encrypts everything with a new
journal key. The old account is only read. See [rewrite/ACCOUNTS.md](rewrite/ACCOUNTS.md).

| | Before | Now |
| --- | --- | --- |
| Notes on the device | Readable | Encrypted |
| Dates of notes on the server | Readable | Hidden |
| The server is sent | The password | A secret derived from it |
| Password derivation | PBKDF2, 600,000 iterations | Argon2id, 64 MiB |
| Device key | Wrapped the encryption key (DEK) | Wraps the journal key |
| Forgotten password | Notes lost, unless a device still had the key | Recovery key |

## In the code

- Keys, slots, password and envelopes: `packages/crypto/src`
- Sign-up, sign-in, unlocking, changing the password: `apps/web/src/features/account/accountKeys.ts`
- The device key: `apps/web/src/features/account/journals.ts`, `packages/store/src/keys.ts`
- Server tables and who may read them: `supabase/migrations/20261226_encrypted_journals.sql`
- `sync` and `store` do not depend on `crypto`: they only ever see sealed bytes. Sync needs a
  permit that only `packages/crypto/src/confirmation.ts` hands out, after the recovery key was
  confirmed.
