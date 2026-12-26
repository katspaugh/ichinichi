import { Context, Effect, Layer, SubscriptionRef } from "effect";
import type { SupabaseClient } from "@supabase/supabase-js";
import { BlobId, BlobStore, RecordId, RecordStore, type SyncPermit } from "@ichinichi/contracts";
import { layer, SyncEngine, unsharedLock } from "@ichinichi/sync";
import { envelope, MemoryRecordStore } from "@ichinichi/testing";
import { describe, expect, it } from "vitest";
import { JournalDirectory, SupabaseDirectory, SupabaseRemote } from "../src/index";
import { local, newJournalId, newUser } from "./local";

const recordId = RecordId.make("r1");
const blobId = BlobId.make(crypto.randomUUID());

describe.skipIf(!local)("the sync engine on a local Supabase", () => {
  it("carries an edit from one device to another without anyone asking", { timeout: 50_000 }, () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const alice = yield* Effect.promise(newUser);
        const journalId = newJournalId();
        const directory = yield* Layer.build(SupabaseDirectory.layer(alice.client));
        yield* Context.get(directory, JournalDirectory).create({
          journalId,
          passwordSlot: "1",
          recoverySlot: "2",
          receipt: null,
        });

        const pendingBlobs = new Set([blobId]);
        const makeDevice = (client: SupabaseClient) =>
          Layer.build(
            // Only crypto may create a permit.
            layer({ journalId } as SyncPermit).pipe(
              Layer.provideMerge(MemoryRecordStore.layer),
              Layer.provide([
                SupabaseRemote.layer(client),
                unsharedLock,
                Layer.mock(BlobStore, {
                  listPending: Effect.sync(() => [...pendingBlobs]),
                  get: () => Effect.succeed(envelope("image")),
                  markUploaded: (id) => Effect.sync(() => void pendingBlobs.delete(id)),
                }),
              ]),
            ),
          );
        const phone = yield* makeDevice(alice.client);
        const laptop = yield* makeDevice(yield* Effect.promise(alice.signInAgain));
        yield* Context.get(laptop, SyncEngine).syncNow;

        const sealed = envelope("typed on the phone");
        yield* Context.get(phone, RecordStore).writeLocal(recordId, sealed, 0);
        const received = yield* Context.get(laptop, RecordStore)
          .get(recordId)
          .pipe(
            Effect.tap(() => Effect.sleep("50 millis")),
            Effect.repeat({ until: (record) => record !== null }),
          );
        expect(received?.incoming).toEqual({ recordId, seq: 1, envelope: sealed });
        expect(pendingBlobs.size).toBe(0);
        const engine = Context.get(phone, SyncEngine);
        yield* engine.syncNow;
        expect(yield* SubscriptionRef.get(engine.status)).toEqual({
          _tag: "Idle",
          problems: [],
          unsynced: 0,
        });
      }).pipe(Effect.scoped, Effect.timeout("45 seconds")),
    ));
});
