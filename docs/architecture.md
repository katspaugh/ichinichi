# Architecture

About the app in `apps/web` and `packages`. The app from before December 27, 2026 is still in
`src`, for going back. It is described in [previous/](previous/architecture.md).

## Packages

| Package | Role |
| --- | --- |
| `core` | Days, notes, editing rules, merging. Pure functions |
| `contracts` | Interfaces between the packages: stores, server, encryption |
| `crypto` | Keys and encryption. See [encryption.md](encryption.md) |
| `journal` | Reads, writes and merges notes, and encrypts them on the way to the store |
| `store` | IndexedDB. Sees only sealed bytes |
| `sync` | Keeps the store and the server in step. Sees only sealed bytes |
| `remote-supabase` | The server side of `contracts`, and sessions |
| `machine` | A small runner for state machines |
| `legacy-import` | Reads the notes from before December 27, 2026 |
| `testing` | Stand-ins and shared tests for the contracts |
| `boundaries` | Which package may import which: `boundaries.json`, checked by a test |

`apps/web` puts them together. Each folder in `apps/web/src/features` is one feature. Most have
a pure state machine (`machine.ts`), a service that runs its commands with Effect
(`service.ts`), and React components that show the state and send events.

## How a note travels

```text
editor -> journal (encrypts) -> store (IndexedDB) -> sync -> server
                                      |
editor <- journal (opens, merges) <---+<- sync <- server
```

- Each edit is stored on the device at once. What a closing page has not stored yet goes to
  localStorage, encrypted, and is stored at the next start.
- Sync sends what was written after three seconds without a keystroke, after 30 seconds of
  typing, or when the page is hidden.
- The server takes a new version of a record only from a device that has seen the last one.
  Otherwise the device merges both versions and sends the result. The text of both is kept.
- Only one tab syncs at a time.

What the app does in detail is in [apps/web/BEHAVIOUR.md](../apps/web/BEHAVIOUR.md), and why in
[rewrite/DECISIONS.md](rewrite/DECISIONS.md).
