import { Effect, Fiber, Result, Stream } from "effect";
import { RecordId, type RecordStore } from "@ichinichi/contracts";
import { envelope, runTest } from "@ichinichi/testing";
import { describe, expect, it } from "vitest";
import { fullName } from "../src/database";
import { freshName, openTab, serverRecord } from "./helpers";

const id = RecordId.make("r1");

const twoTabs = Effect.suspend(() => {
  const name = freshName();
  return Effect.all([openTab(name), openTab(name), Effect.succeed(name)]);
});

const listen = (store: RecordStore["Service"], count: number) =>
  store.changes.pipe(
    Stream.take(count),
    Stream.runCollect,
    Effect.forkChild({ startImmediately: true }),
  );

describe("two tabs", () => {
  it("lets only one of two simultaneous writes through", () =>
    runTest(Effect.gen(function* () {
      const [a, b] = yield* twoTabs;
      for (let revision = 0; revision < 10; revision++) {
        const outcomes = yield* Effect.all(
          [a, b].map((tab) => Effect.result(tab.records.writeLocal(id, envelope(), revision))),
          { concurrency: "unbounded" },
        );
        expect(outcomes.filter(Result.isSuccess)).toHaveLength(1);
        expect(outcomes.filter(Result.isFailure)).toMatchObject([
          { failure: { _tag: "StaleRecord" } },
        ]);
      }
    })));

  it("hear each other's changes", () =>
    runTest(Effect.gen(function* () {
      const [a, b] = yield* twoTabs;
      const heardByA = yield* listen(a.records, 2);
      const heardByB = yield* listen(b.records, 2);
      yield* a.records.writeLocal(id, envelope(), 0);
      yield* Effect.sleep("50 millis");
      yield* b.records.receive([serverRecord("r2")]);
      expect(yield* Fiber.join(heardByA)).toEqual(["r1", "r2"]);
      expect(yield* Fiber.join(heardByB)).toEqual(["r1", "r2"]);
    })));

  it("find a change as soon as they hear of it", () =>
    runTest(Effect.gen(function* () {
      const [a, b] = yield* twoTabs;
      for (let revision = 0; revision < 20; revision++) {
        const heard = yield* listen(b.records, 1);
        const local = envelope();
        const write = yield* Effect.forkChild(a.records.writeLocal(id, local, revision));
        yield* Fiber.join(heard);
        expect((yield* b.records.get(id))?.local).toEqual(local);
        yield* Fiber.join(write);
      }
    })));

  it("hear of a write made just before the other tab closes", () =>
    runTest(Effect.gen(function* () {
      const name = freshName();
      const tab = yield* openTab(name);
      const heard = yield* listen(tab.records, 1);
      yield* Effect.scoped(
        Effect.flatMap(openTab(name), ({ records }) => records.writeLocal(id, envelope(), 0)),
      );
      expect(yield* Fiber.join(heard)).toEqual([id]);
    })));

  it("ignore messages they do not understand", () =>
    runTest(Effect.gen(function* () {
      const [a, b, name] = yield* twoTabs;
      const heard = yield* listen(a.records, 1);
      const channel = new BroadcastChannel(fullName(name));
      for (const message of [null, "r9", { ids: ["r9"] }, [1], [""]]) channel.postMessage(message);
      channel.close();
      yield* Effect.sleep("50 millis");
      yield* b.records.writeLocal(id, envelope(), 0);
      expect(yield* Fiber.join(heard)).toEqual([id]);
    })));
});
