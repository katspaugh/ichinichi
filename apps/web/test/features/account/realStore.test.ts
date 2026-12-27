// @vitest-environment node
import "fake-indexeddb/auto";
import { createJournalKey } from "@ichinichi/crypto";
import { runTest } from "@ichinichi/testing";
import { Effect, Layer, type Scope } from "effect";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it } from "vitest";
import { catchUp, moveTo } from "../../../src/features/account/join";
import {
  DeviceJournals,
  newJournalId,
  notesOf,
  openActive,
} from "../../../src/features/account/journals";
import * as Registry from "../../../src/features/account/registry";
import { openJournal, p, textsOf, write } from "./device";

const account = { id: "user-1", email: "ann@example.org" };
const { DeviceRegistry, withInfo } = Registry;

/** One life of the app, on the store and the registry that the browser gets. */
const run = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    Registry.DeviceRegistry | DeviceJournals | Scope.Scope
  >,
) =>
  Effect.scoped(
    Effect.provide(effect, Layer.fresh(Layer.mergeAll(Registry.layer, DeviceJournals.layer))),
  );

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

const databaseNames = Effect.promise(async () =>
  (await indexedDB.databases()).map(({ name }) => name ?? ""),
);

describe("journals in IndexedDB", () => {
  it("the first start makes one, and the next start opens it again", () =>
    runTest(
      Effect.gen(function* () {
        const id = yield* run(
          Effect.gen(function* () {
            const active = yield* openActive;
            yield* write(active, "01-03-2024", "kept");
            return active.id;
          }),
        );
        yield* run(
          Effect.gen(function* () {
            const active = yield* openActive;
            expect(active.id).toBe(id);
            expect(yield* textsOf(active)).toEqual({ "01-03-2024": p("kept") });
          }),
        );
        expect(yield* databaseNames).toContain(`sealed-journal/journal-${id}`);
      }),
    ));

  it("a second journal gets its own database and keys, and both stay readable", () =>
    runTest(
      Effect.gen(function* () {
        const [local, cloud] = yield* run(
          Effect.gen(function* () {
            const active = yield* openActive;
            yield* write(active, "01-03-2024", "only here");
            const id = yield* newJournalId;
            yield* (yield* DeviceRegistry).change((now) => withInfo(now, id, { account }));
            const key = yield* createJournalKey;
            const target = yield* (yield* DeviceJournals).create(id, key, null);
            yield* write(target, "02-03-2024", "only in the account");
            yield* moveTo(active, target, account, true);
            return [active.id, id];
          }),
        );
        yield* run(
          Effect.gen(function* () {
            const active = yield* openActive;
            expect(active.id).toBe(cloud);
            expect(yield* textsOf(active)).toEqual({
              "01-03-2024": p("only here"),
              "02-03-2024": p("only in the account"),
            });
            const old = yield* openJournal(local);
            expect(yield* textsOf(old)).toEqual({ "01-03-2024": p("only here") });
            // An older tab still writes there.
            yield* write(old, "03-03-2024", "late");
            expect(yield* catchUp(active, yield* notesOf(active))).toBe(0);
            expect((yield* textsOf(active))["03-03-2024"]).toBe(p("late"));
          }),
        );
        const names = yield* databaseNames;
        expect(names).toContain(`sealed-journal/journal-${local}`);
        expect(names).toContain(`sealed-journal/journal-${cloud}`);
      }),
    ));

  it("making a journal again keeps the keys that are there", () =>
    runTest(
      Effect.gen(function* () {
        const id = yield* newJournalId;
        const create = Effect.gen(function* () {
          return yield* (yield* DeviceJournals).create(id, yield* createJournalKey, null);
        });
        yield* run(Effect.flatMap(create, (journal) => write(journal, "01-03-2024", "first")));
        const texts = yield* run(Effect.flatMap(create, textsOf));
        expect(texts).toEqual({ "01-03-2024": p("first") });
      }),
    ));
});
