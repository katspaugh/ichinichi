import { Cause, Effect, Layer, Queue, Stream } from "effect";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  Offline,
  RemoteJournal,
  type PushOutcome,
} from "@ichinichi/contracts";
import { asUser, databaseError, request, storageError } from "./session";
import {
  decode,
  envelopeArguments,
  packEnvelope,
  PulledRows,
  PushReply,
  ROW_COLUMNS,
  toRecord,
  unpackEnvelope,
} from "./wire";

const BUCKET = "journal-blobs";
const decodeRows = decode(PulledRows);
const decodeReply = decode(PushReply);

/** Every record is asked for by its owner, whose files lie under their own id. */
const make = (client: SupabaseClient): RemoteJournal["Service"] =>
  RemoteJournal.of({
    pull: (journalId, after, limit) =>
      asUser(client, () =>
        Effect.gen(function* () {
          const { data, error, status } = yield* request((signal) =>
            client
              .from("journal_records")
              .select(`change,${ROW_COLUMNS}`)
              .eq("journal_id", journalId)
              .gt("change", after ?? "0")
              .order("change")
              // One more than asked for, to learn whether there are more.
              .limit(limit + 1)
              .abortSignal(signal),
          );
          if (error) return yield* databaseError(status, error.message);
          const rows = yield* decodeRows(data);
          const page = rows.slice(0, limit);
          return {
            records: page.map(toRecord),
            cursor: String(page.at(-1)?.change ?? after ?? "0"),
            hasMore: rows.length > page.length,
          };
        }),
      ),

    push: (journalId, recordId, baseSeq, envelope) =>
      asUser(client, () =>
        Effect.gen(function* () {
          const { data, error, status } = yield* request((signal) =>
            client
              .rpc("push_journal_record", {
                p_journal_id: journalId,
                p_record_id: recordId,
                p_base_seq: baseSeq,
                ...envelopeArguments(envelope),
              })
              .abortSignal(signal),
          );
          if (error) return yield* databaseError(status, error.message);
          const reply = yield* decodeReply(data);
          const outcome: PushOutcome = reply.accepted
            ? { _tag: "Accepted", record: { recordId, seq: baseSeq + 1, envelope } }
            : { _tag: "Conflict", current: reply.current && toRecord(reply.current) };
          return outcome;
        }),
      ),

    putBlob: (journalId, blobId, envelope) =>
      asUser(client, (userId) =>
        Effect.gen(function* () {
          const { error } = yield* request(() =>
            client.storage
              .from(BUCKET)
              .upload(`${userId}/${journalId}/${blobId}`, packEnvelope(envelope), {
                contentType: "application/octet-stream",
              }),
          );
          // Blobs never change, so one that is there already is this one.
          if (error && error.statusCode !== "409") return yield* storageError(error);
        }),
      ),

    getBlob: (journalId, blobId) =>
      asUser(client, (userId) =>
        Effect.gen(function* () {
          const { data, error } = yield* request((signal) =>
            client.storage
              .from(BUCKET)
              .download(`${userId}/${journalId}/${blobId}`, {}, { signal }),
          );
          if (error?.message === "Object not found") return null;
          if (error) return yield* storageError(error);
          const file = yield* request(() => data.arrayBuffer());
          return yield* unpackEnvelope(new Uint8Array(file));
        }),
      ),

    changes: (journalId) =>
      Stream.callback<void, Offline>((queue) => {
        const hint = () => Queue.offerUnsafe(queue, undefined);
        const fail = () => Queue.failCauseUnsafe(queue, Cause.fail(new Offline()));
        let later: ReturnType<typeof setTimeout> | undefined;
        return Effect.acquireRelease(
          Effect.sync(() =>
            client
              // A name of its own: the client refuses a second channel with the same one.
              .channel(`journal:${journalId}:${crypto.randomUUID()}`)
              .on(
                "postgres_changes",
                { event: "UPDATE", schema: "public", table: "journals", filter: `id=eq.${journalId}` },
                hint,
              )
              // Comes some seconds after "SUBSCRIBED", when the server really listens.
              // Changes may have been missed until now, so it is a hint too. After a cold
              // start the server still loses changes for some seconds, hence the second.
              .on("system", {}, ({ extension, status }: { extension?: string; status?: string }) => {
                if (extension !== "postgres_changes") return;
                if (status !== "ok") return fail();
                hint();
                later = setTimeout(hint, 5_000);
              })
              .subscribe((status) => {
                if (status !== "SUBSCRIBED") fail();
              }),
          ),
          (channel) =>
            Effect.promise(() => {
              clearTimeout(later);
              return client.removeChannel(channel);
            }),
        );
      }),
  });

export const layer = (client: SupabaseClient): Layer.Layer<RemoteJournal> =>
  Layer.succeed(RemoteJournal, make(client));
