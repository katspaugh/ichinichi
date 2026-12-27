import { runTest } from "@ichinichi/testing";
import { Effect, Exit, Fiber } from "effect";
import { expect, it } from "vitest";
import { makeClassifier } from "../../src/features/autotags/classifier";
import { fakeModel, found } from "./fakeModel";

const ask = (text: string, custom: string[] = []) => ({ text, custom });

it("starts one worker, with the first text, and reports what it does", () =>
  runTest(
    Effect.gen(function* () {
      const { workers, createWorker } = fakeModel((text) => found(text));
      const heard: string[] = [];
      const model = yield* makeClassifier(createWorker, (message) => heard.push(message));
      expect(workers).toHaveLength(0);
      expect(yield* model.classify(ask("run"))).toEqual(["run"]);
      expect(yield* model.classify(ask("yoga"))).toEqual(["yoga"]);
      expect(workers).toHaveLength(1);
      expect(heard).toEqual(["Passage 1/1", "Passage 1/1"]);
    }),
  ));

it("takes every type that it asked about, whatever its name", () =>
  runTest(
    Effect.gen(function* () {
      const { createWorker } = fakeModel(() => found("5k-run", "yoga"));
      const model = yield* makeClassifier(createWorker, () => undefined);
      expect(yield* model.classify(ask("ran", ["5k-run"]))).toEqual(["5k-run", "yoga"]);
    }),
  ));

it.each([
  ["a type that it was not asked about", { type: "result", tags: ["pottery"] }],
  ["an answer that makes no sense", { type: "result", tags: ["<b>"] }],
  ["a message of another kind", "hello"],
  ["an error", { type: "error" }],
])("ends the worker after %s, and starts a new one next time", (_, answer) =>
  runTest(
    Effect.gen(function* () {
      const { workers, createWorker } = fakeModel((text) => (text === "bad" ? answer : found("run")));
      const model = yield* makeClassifier(createWorker, () => undefined);
      expect(Exit.isFailure(yield* Effect.exit(model.classify(ask("bad"))))).toBe(true);
      expect(workers[0].isEnded).toBe(true);
      expect(yield* model.classify(ask("good"))).toEqual(["run"]);
      expect(workers).toHaveLength(2);
    }),
  ),
);

it("gives up on a worker that is silent for too long", () =>
  runTest(
    Effect.gen(function* () {
      const { workers, createWorker } = fakeModel(() => undefined);
      const model = yield* makeClassifier(createWorker, () => undefined, 30);
      const error = yield* Effect.flip(model.classify(ask("slow")));
      expect(error.message).toMatch(/took too long/);
      expect(workers[0].isEnded).toBe(true);
    }),
  ));

it("ends the worker when it is stopped, interrupted, or the app closes", () =>
  runTest(
    Effect.gen(function* () {
      const { workers, createWorker } = fakeModel((text) => (text === "slow" ? undefined : found()));
      yield* Effect.scoped(
        Effect.gen(function* () {
          const model = yield* makeClassifier(createWorker, () => undefined);
          const running = yield* Effect.forkChild(model.classify(ask("slow")), {
            startImmediately: true,
          });
          yield* Fiber.interrupt(running);
          expect(workers[0].isEnded).toBe(true);
          yield* model.classify(ask("quick"));
          yield* model.stop;
          expect(workers[1].isEnded).toBe(true);
          yield* model.classify(ask("quick"));
        }),
      );
      expect(workers.map(({ isEnded }) => isEnded)).toEqual([true, true, true]);
    }),
  ));
