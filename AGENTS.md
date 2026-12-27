# Ichinichi

Minimalist daily notes app. Year-at-a-glance calendar. Local-first, optional cloud sync. Notes are encrypted on the device and on the server. Today and yesterday editable, empty days for up to a month, other past days read-only, future disabled.

## Two apps in this repository

- **The app**: `apps/web` and `packages`. Effect 4, React 19, one state machine for each feature. Changes go here. Read `docs/architecture.md`, `docs/encryption.md` and `apps/web/BEHAVIOUR.md` first.
- **The previous app**: `src`, `tests`. Replaced on December 27, 2026 and kept for going back. The sections from "Tech Stack" on are about it, and so is `yarn dev`.

For the app: `yarn workspace @ichinichi/web dev`, `yarn typecheck`, `yarn lint`, `yarn knip`, `yarn test`, `yarn workspace @ichinichi/web test:e2e`. Which package may import which is in `packages/boundaries/boundaries.json`. Never build it with the previous app's Supabase project as `VITE_SUPABASE_URL`.

## Core Rules

- One note/day, key: DD-MM-YYYY
- URL params: ?date=DD-MM-YYYY note, ?year=YYYY calendar
- Escape closes modal; arrows navigate when not editing

## Dev Workflow

1. Write failing test reproducing bug first
2. Fix with minimal changes
3. Verify test passes
4. `npm test` — no regressions
5. `npm run typecheck` — no type errors

## Tech Stack (previous app, like everything below)

React 19 + TypeScript, Vite, RxDB (Dexie/IndexedDB), Supabase (optional sync), CSS custom properties

## Architecture

- UI: `src/components` — pure views
- Controllers: `src/controllers` — view models, orchestration
- Domain: `src/domain` — types, interfaces, rules (crypto, vault, weather)
- Infra: `src/storage`, `src/services` — crypto, persistence, backend

### Result Type

Functional `Result<T, E>` in domain layer.

### DI

Domain defines interfaces → infra implements → `contexts/ServiceProvider.tsx` provides.

### State Management

**RxDB subscriptions** (`useNoteRepository`): notes, dates and sync status flow from RxDB into one reducer.

**Phase-gated reducers** (`useVault`, `useVaultMachine`, `useAuth`): component-scoped state machines using `useReducer` + `useEffect`. Follow these rules strictly:

1. **Discriminated `Phase` union** — explicit states (e.g. `"idle" | "signingIn" | "signingOut"`). Every async operation gets its own phase.
2. **Pure exported reducer** — all state transitions are synchronous. Reducer is the single source of truth. Export it for unit testing.
3. **Phase-gated effects** — each async actor is one `useEffect`. First line: `if (state.phase !== "thePhase") return;`. Effect fires only when entering that phase.
4. **Effects only dispatch actions** — never mutate state, never set phase, never call other effects. On completion/error, dispatch an action back to the reducer.
5. **Auto-transitions in the reducer** — when state A should immediately proceed to state B (e.g. locked → unlocking when password available), do it in the reducer (see `maybeAutoUnlock`, `evaluate`), not in an effect.
6. **Cancellation in cleanup** — every async effect returns a cleanup that sets `cancelled = true` or calls `cancel()` from `createCancellableOperation`.

Reference implementations: `useVault.ts` (simplest), `useAuth.ts` (most effects), `useVaultMachine.ts` (`evaluate` pattern).

### Patterns to Avoid

- **Effect-to-effect communication** → effects reading results of other effects instead of going through the reducer. This is how useEffect hell starts.
- **Dispatching in a useEffect to trigger another useEffect** → use auto-transitions in the reducer instead.
- Multiple useEffects on shared state → race conditions; prefer a phase-gated reducer
- Refs updated in one effect, read in async callback of another → stale values
- `cancelled` flag without operation cancellation → side effects still run
- Fire-and-forget `void promise.then(...)` → no tracking/cancellation/error handling

## Architecture Invariants

Hard rules. Violations MUST be fixed before commit. CI and the pre-commit hook run ESLint, which checks layer boundaries. The ast-grep rules in `rules/` are not run automatically: check casts and catch blocks yourself.

### Layer Boundaries (enforced by ESLint `no-restricted-imports`)

- **Components** → may import from: controllers, contexts, hooks, types, utils. NOT from: storage, domain, lib.
- **Domain** → may import from: storage (interfaces only), types. NOT from: components, controllers, hooks.
- **Infrastructure** (storage/services) → NOT from: components, controllers, hooks. Not checked by ESLint.
- Exception: `NoteEditor` imports editor-specific services. `AppBootstrap` imports `services/supabase`.

### DO NOT: Use `as` Casts on External Data

All data entering the app from IndexedDB, Supabase, localStorage JSON, or decrypted payloads MUST pass through a parse function in `src/storage/parsers.ts`. Parse functions validate shape and return `T | null`.

```typescript
// WRONG — silent corruption if schema drifts
const row = data as RemoteNoteRow;

// RIGHT — fails safely at the boundary
const row = parseRemoteNoteRow(data);
if (!row) return err({ type: "ParseError", message: "Invalid remote row" });
```

### DO NOT: Swallow Errors Silently

Empty `catch {}` blocks hide bugs. Use `reportError()` from `src/utils/errorReporter.ts`:

```typescript
// WRONG
} catch {
  // not critical
}

// RIGHT
} catch (error) {
  reportError("moduleName.functionName", error);
}
```

### DO NOT: Chain useEffects

New component-level async state MUST use the phase-gated reducer pattern. DO NOT chain useEffects where one effect's output triggers another via shared state or refs. Route ALL async state transitions through a reducer.

- ESLint warns at 6 useEffect calls per component/hook. It never fails the build.
- Aim for 3 or fewer. If you need more, use a phase-gated reducer instead.
- Reference: `useVault.ts` (simplest), `useAuth.ts` (most effects), `useVaultMachine.ts` (`evaluate` pattern).

### MUST: Use `reportError()` in New Catch Blocks

Every new `catch` block in storage or domain code must call `reportError(context, error)`. No exceptions. Genuinely intentional suppressions (e.g., DOM range errors, Intl API unavailability) keep `catch {}` but must include `// INTENTIONAL: <reason>`.

## Data Model (src/types/index.ts)

- Note: date, content (sanitized HTML), updatedAt, weather?
- RxDB note doc also carries `sectionTypes` (schema v1), derived from `content` on every write path (save, replication pull, legacy migration). Never authored directly.
- NoteImage: id, noteDate, type, filename, mimeType, width, height, size, createdAt

## App Modes

- Local (default): no account
- Cloud (while signed in): Supabase auth + encrypted sync. The local database stays the source for the UI

## Storage & Encryption

- RxDB database per user: `ichinichi-<userId>` or `ichinichi-local` → `notes`, `images` (file as attachment)
- Edits the database does not have yet: localStorage `dailynote_unsaved_edit_v1_*` (`src/storage/unsavedEdits.ts`)
- Local data is plain. AES-GCM only on the way to Supabase. `key_id` on each server row selects the key
- Vault meta: localStorage `dailynote_vault_meta_v1`
- Device key: non-exportable CryptoKey in IndexedDB (`dailynotes-vault`)
- Password wrap: PBKDF2 SHA-256, 600k iterations
- `dailynotes-unified` is the old database, read once for migration (`legacyMigration.ts`)

## Sync (Cloud)

- RxDB replication with custom Supabase handlers: `src/storage/rxdb/replication.ts`
- Pull by `(_modified, date)` checkpoint; realtime events in between
- Push guarded by the last seen `updated_at`. On conflict `conflictHandler.ts` keeps the text of both versions (`src/utils/mergeNotes.ts`)
- Undecryptable rows are skipped, never written as empty notes
- If the server's version cannot be decrypted, the local note is kept, listed in `src/storage/unsentNotes.ts` and shown as a sync error. Both versions are merged once the key arrives

## Editor & Images

- Today and read-only days: `NoteLogView` (entries). Editable past days: `NoteEditor`
- ContentEditable; HTML sanitized on encrypt/decrypt
- Inline image: paste/drop, compressed. `data-image-id` attrs, URLs via `ImageUrlManager`

## Habits

- A habit is a pinned section type (`+run`). Done on a day = that day's note has the section. No separate store.
- Pinned list: device preference (`services/habitPreferences.ts`, localStorage). Pure helpers in `utils/habits.ts`; view model in `hooks/useHabits.ts`.
- Surfaces: chips under the composer (today only), hue dots in calendar cells, streaks in the note header, pin toggles in Settings.

## UI Flows

- Intro modal → first run
- Mode choice → local notes exist
- Vault unlock → device key missing
- Cloud auth → sign-in/sign-up

## Structure

```
src/
  components/    Calendar, NoteLog, NoteEditor, AppModals, SettingsSidebar, Search, ...
  controllers/   useAppController, useAppModalsController
  contexts/      AppMode/Routing/ActiveVault/NoteRepository/Service/Weather providers
  domain/        crypto, vault, weather, Result and error types
  hooks/         useNoteRepository, auth/vault state machines, UI hooks
  services/      vaultService, e2eeService, supabase client, preferences
  storage/       rxdb/ (database, schemas, replication, repositories), keys, parsers, old-data migration
  workers/       activity tag classifier
  utils/         date, note rules, sanitization, URL state, images
  styles/        reset/theme/components
  types/         shared types
```

## Reference Docs

All about the previous app:

- `docs/previous/app-spec.md` — business logic, flows
- `docs/previous/architecture.md` — layer boundaries
- `docs/previous/data-flow.md` — local storage and cloud sync
- `docs/previous/key-derivation.md` — KEK/DEK, unlock flow

