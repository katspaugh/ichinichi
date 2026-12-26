import { Context, Effect, Equal, Layer, Schema } from "effect";
import type { SupabaseClient } from "@supabase/supabase-js";
import { JournalId, Rejected, type RemoteError } from "@ichinichi/contracts";
import { asUser, databaseError, request } from "./session";
import { decode } from "./wire";

/** The journal key as wrapped by the crypto package, in its JSON form. */
export type WrappedKey = Schema.Json;

export interface JournalEntry {
  readonly journalId: JournalId;
  readonly passwordSlot: WrappedKey;
  readonly recoverySlot: WrappedKey;
  /** Sealed proof that the recovery key was confirmed. Null until it was. */
  readonly receipt: Schema.Json;
}

/** The account's journals and their wrapped keys. The server cannot unwrap them. */
export class JournalDirectory extends Context.Service<
  JournalDirectory,
  {
    /** Oldest first. */
    readonly list: Effect.Effect<ReadonlyArray<JournalEntry>, RemoteError>;
    /**
     * Repeating it with the same keys is harmless. With other keys it is refused,
     * since the ones on the server may be the only way to open the journal.
     */
    create(entry: JournalEntry): Effect.Effect<void, RemoteError>;
    /** Fields left out stay as they are. A replaced slot cannot be brought back. */
    update(
      journalId: JournalId,
      changes: Partial<Omit<JournalEntry, "journalId">>,
    ): Effect.Effect<void, RemoteError>;
  }
>()("@ichinichi/remote-supabase/JournalDirectory") {}

const decodeEntries = decode(
  Schema.Array(
    Schema.Struct({
      id: JournalId,
      password_slot: Schema.Json,
      recovery_slot: Schema.Json,
      receipt: Schema.Json,
    }),
  ),
);

const make = (client: SupabaseClient): JournalDirectory["Service"] => {
  const journals = () => client.from("journals");
  const load = Effect.gen(function* () {
    const { data, error, status } = yield* request((signal) =>
      journals()
        .select("id,password_slot,recovery_slot,receipt")
        .order("created_at")
        .order("id")
        .abortSignal(signal),
    );
    if (error) return yield* databaseError(status, error.message);
    return (yield* decodeEntries(data)).map((row) => ({
      journalId: row.id,
      passwordSlot: row.password_slot,
      recoverySlot: row.recovery_slot,
      receipt: row.receipt,
    }));
  });

  return JournalDirectory.of({
    list: asUser(client, () => load),

    create: ({ journalId, passwordSlot, recoverySlot, receipt }) =>
      asUser(client, () =>
        Effect.gen(function* () {
          const row = {
            id: journalId,
            password_slot: passwordSlot,
            recovery_slot: recoverySlot,
            receipt,
          };
          const created = yield* request((signal) => journals().insert(row).abortSignal(signal));
          if (!created.error) return;
          if (created.status !== 409) {
            return yield* databaseError(created.status, created.error.message);
          }
          // It exists. Compared here, because a filter would put the keys in a URL,
          // and so in the server's logs.
          const existing = (yield* load).find((entry) => entry.journalId === journalId);
          if (!existing || !Equal.equals(existing, { journalId, passwordSlot, recoverySlot, receipt })) {
            return yield* new Rejected({ message: "This journal already has other keys" });
          }
        }),
      ),

    update: (journalId, { passwordSlot, recoverySlot, receipt }) =>
      asUser(client, () =>
        Effect.gen(function* () {
          const { data, error, status } = yield* request((signal) =>
            journals()
              // The client leaves out undefined fields.
              .update({ password_slot: passwordSlot, recovery_slot: recoverySlot, receipt })
              .eq("id", journalId)
              .select("id")
              .abortSignal(signal),
          );
          if (error) return yield* databaseError(status, error.message);
          if (data.length === 0) return yield* new Rejected({ message: "No such journal" });
        }),
      ),
  });
};

export const layer = (client: SupabaseClient): Layer.Layer<JournalDirectory> =>
  Layer.succeed(JournalDirectory, make(client));
