# Architecture

> About the app from before December 27, 2026, in `src`. For the present one see
> [architecture.md](../architecture.md) and [encryption.md](../encryption.md).

## Layers

| Layer | Folders | Role |
| --- | --- | --- |
| UI | `src/components` | Views |
| Orchestration | `src/controllers`, `src/contexts`, `src/hooks` | State, effects, view models |
| Domain | `src/domain` | Types, interfaces and rules for crypto, vault and weather |
| Infrastructure | `src/storage`, `src/services` | RxDB, sync, encryption, Supabase |

`src/contexts/ServiceProvider.tsx` creates the Supabase-backed services and passes
them down through React context.

## Import rules

ESLint enforces these. Type-only imports are allowed.

- Components do not import from `storage`, `domain` or `lib`.
- Domain does not import from `components`, `controllers` or `hooks`.

Infrastructure should not import from the UI or orchestration layers. Nothing
checks this automatically.

## Encryption boundary

Notes and images are plain on the device and encrypted before upload. The
replication modifiers in `src/storage/rxdb/replication.ts` are the only place where
notes cross that boundary. See [data-flow.md](./data-flow.md).

## Errors

Repositories return `Result<T, E>` (`src/domain/result.ts`) instead of throwing.
Unexpected errors go to `reportError()` in `src/utils/errorReporter.ts`.
