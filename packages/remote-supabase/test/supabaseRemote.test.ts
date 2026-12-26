import { Context, Effect, Layer, Queue, Stream } from "effect";
import type { SupabaseClient } from "@supabase/supabase-js";
import { BlobId, RecordId, RemoteJournal, type JournalId } from "@ichinichi/contracts";
import { describeRemoteJournal, envelope, runTest } from "@ichinichi/testing";
import { beforeAll, describe, expect, it } from "vitest";
import { JournalDirectory, SupabaseDirectory, SupabaseRemote } from "../src/index";
import { local, newClient, newJournalId, newUser, type User } from "./local";

const remoteFor = (client: SupabaseClient) =>
  Effect.map(Layer.build(SupabaseRemote.layer(client)), Context.get(RemoteJournal));
const directoryFor = (client: SupabaseClient) =>
  Effect.map(Layer.build(SupabaseDirectory.layer(client)), Context.get(JournalDirectory));

const slots = { passwordSlot: { v: 1, wrapped: "cGFzcw==" }, recoverySlot: { v: 1, wrapped: "cmVj" }, receipt: null };
const createJournal = Effect.fnUntraced(function* (client: SupabaseClient, journalId: JournalId = newJournalId()) {
  yield* (yield* directoryFor(client)).create({ journalId, ...slots });
  return journalId;
});
const record = RecordId.make("r1");
const blob = BlobId.make("11111111-1111-4111-8111-111111111111");

describe.skipIf(!local)("on a local Supabase", () => {
  let alice: User;
  let laptop: SupabaseClient;
  let mallory: User;
  beforeAll(async () => {
    [alice, mallory] = await Promise.all([newUser(), newUser()]);
    laptop = await alice.signInAgain();
  });

  describeRemoteJournal(
    "Supabase",
    Effect.gen(function* () {
      return {
        a: yield* remoteFor(alice.client),
        b: yield* remoteFor(laptop),
        journalId: yield* createJournal(alice.client),
      };
    }),
  );

  describe("another user", () => {
    it("cannot read, change or detect records and blobs, even knowing every id", () =>
      runTest(
        Effect.gen(function* () {
          const journalId = yield* createJournal(alice.client);
          const [mine, theirs] = [yield* remoteFor(alice.client), yield* remoteFor(mallory.client)];
          const sealed = envelope("private");
          yield* mine.push(journalId, record, 0, sealed);
          yield* mine.putBlob(journalId, blob, sealed);

          // Each answer is the same as for a journal that does not exist.
          for (const id of [journalId, newJournalId()]) {
            expect(yield* theirs.pull(id, null, 10)).toEqual({ records: [], cursor: "0", hasMore: false });
            expect(yield* Effect.flip(theirs.push(id, record, 1, envelope()))).toMatchObject({
              _tag: "Rejected",
              message: "no such journal",
            });
            expect(yield* theirs.getBlob(id, blob)).toBeNull();
            const { error } = yield* Effect.promise(() =>
              mallory.client.storage.from("journal-blobs").upload(`${alice.id}/${id}/${blob}`, "x"),
            );
            expect(error?.message).toBe("new row violates row-level security policy");
            const listed = yield* Effect.promise(() =>
              mallory.client.storage.from("journal-blobs").list(`${alice.id}/${id}`),
            );
            expect(listed.data).toEqual([]);
          }
          // Their own client looks under their own id. This asks for the real object.
          const download = (client: SupabaseClient, id: JournalId) =>
            Effect.promise(async () => {
              const path = `${alice.id}/${id}/${blob}`;
              const { data, error } = await client.storage.from("journal-blobs").download(path);
              return { hasData: data !== null, message: error?.message };
            });
          expect(yield* download(alice.client, journalId)).toMatchObject({ hasData: true });
          const refused = yield* download(mallory.client, journalId);
          expect(refused).toEqual({ hasData: false, message: "Object not found" });
          expect(refused).toEqual(yield* download(mallory.client, newJournalId()));
          // Taking the same id gives a journal of their own, and touches nothing.
          yield* createJournal(mallory.client, journalId);
          yield* theirs.push(journalId, record, 0, envelope("other"));
          expect((yield* mine.pull(journalId, null, 10)).records).toEqual([
            { recordId: record, seq: 1, envelope: sealed },
          ]);
          expect(yield* mine.getBlob(journalId, blob)).toEqual(sealed);
        }),
      ));

    it("cannot see or replace wrapped keys", () =>
      runTest(
        Effect.gen(function* () {
          const journalId = yield* createJournal(alice.client);
          const theirs = yield* directoryFor(mallory.client);
          expect((yield* theirs.list).map((entry) => entry.journalId)).not.toContain(journalId);
          const error = yield* Effect.flip(theirs.update(journalId, { passwordSlot: "x" }));
          expect(error).toMatchObject({ _tag: "Rejected", message: "No such journal" });
        }),
      ));
  });

  it("passes on records and blobs written by a newer app", () =>
    runTest(
      Effect.gen(function* () {
        const journalId = yield* createJournal(alice.client);
        const remote = yield* remoteFor(alice.client);
        for (const [index, v] of [2, 2 ** 32 + 1, Number.MAX_SAFE_INTEGER].entries()) {
          const newer = { ...envelope("newer"), v };
          const id = BlobId.make(crypto.randomUUID());
          yield* remote.push(journalId, record, index, newer);
          yield* remote.putBlob(journalId, id, newer);
          expect((yield* remote.pull(journalId, null, 10)).records[0].envelope).toEqual(newer);
          expect(yield* remote.getBlob(journalId, id)).toEqual(newer);
        }
      }),
    ));

  it("does not let the owner delete or overwrite a blob", () =>
    runTest(
      Effect.gen(function* () {
        const journalId = yield* createJournal(alice.client);
        const remote = yield* remoteFor(alice.client);
        const sealed = envelope("first");
        yield* remote.putBlob(journalId, blob, sealed);
        yield* remote.putBlob(journalId, blob, envelope("second"));
        const path = `${alice.id}/${journalId}/${blob}`;
        yield* Effect.promise(() => alice.client.storage.from("journal-blobs").remove([path]));
        expect(yield* remote.getBlob(journalId, blob)).toEqual(sealed);
      }),
    ));

  it("tells a client without a session, instead of showing it an empty journal", () =>
    runTest(
      Effect.gen(function* () {
        const journalId = yield* createJournal(alice.client);
        const remote = yield* remoteFor(newClient());
        for (const call of [
          remote.pull(journalId, null, 10),
          remote.push(journalId, record, 0, envelope()),
          remote.putBlob(journalId, blob, envelope()),
          remote.getBlob(journalId, blob),
        ]) {
          expect((yield* Effect.flip(Effect.asVoid(call)))._tag).toBe("Unauthorized");
        }
      }),
    ));

  it("hints at changes by the user's other device, and at nobody else's", { timeout: 50_000 }, () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const journalId = yield* createJournal(alice.client);
        yield* createJournal(mallory.client, journalId);
        const listen = Effect.fnUntraced(function* (client: SupabaseClient) {
          const hints = yield* Queue.unbounded<void>();
          yield* (yield* remoteFor(client)).changes(journalId).pipe(
            Stream.runForEach(() => Queue.offer(hints, undefined)),
            Effect.forkScoped,
          );
          // Two of them say that it listens. Whatever follows is a change.
          yield* Queue.takeN(hints, 2);
          return hints;
        });
        const [mine, theirs] = yield* Effect.all([listen(alice.client), listen(mallory.client)], {
          concurrency: "unbounded",
        });
        yield* (yield* remoteFor(laptop)).push(journalId, record, 0, envelope());
        yield* Queue.take(mine);
        yield* Effect.sleep("500 millis");
        expect(yield* Queue.size(theirs)).toBe(0);
      }).pipe(Effect.scoped, Effect.timeout("45 seconds")),
    ));

  describe("journal directory", () => {
    it("returns wrapped keys as they were stored, and replaces only the given ones", () =>
      runTest(
        Effect.gen(function* () {
          const directory = yield* directoryFor(alice.client);
          const journalId = yield* createJournal(alice.client);
          const find = Effect.map(directory.list, (all) =>
            all.find((entry) => entry.journalId === journalId),
          );
          expect(yield* find).toEqual({ journalId, ...slots });
          yield* directory.update(journalId, { passwordSlot: { v: 1, wrapped: "bmV3" } });
          yield* directory.update(journalId, { receipt: { sealed: "cHJvb2Y=" } });
          expect(yield* find).toEqual({
            journalId,
            passwordSlot: { v: 1, wrapped: "bmV3" },
            recoverySlot: slots.recoverySlot,
            receipt: { sealed: "cHJvb2Y=" },
          });
        }),
      ));

    it("accepts a repeated creation, but never replaces keys that way", () =>
      runTest(
        Effect.gen(function* () {
          const directory = yield* directoryFor(alice.client);
          const journalId = yield* createJournal(alice.client);
          // The server does not keep the order of fields.
          const { v, wrapped } = slots.passwordSlot;
          yield* directory.create({ journalId, ...slots, passwordSlot: { wrapped, v } });
          const other = { journalId, ...slots, recoverySlot: "other" };
          expect((yield* Effect.flip(directory.create(other)))._tag).toBe("Rejected");
        }),
      ));
  });
});
