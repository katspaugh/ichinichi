import { Effect, Option, Schema, type Scope } from "effect";
import { candidatesFor } from "./activities";
import type { WorkerRequest } from "./activityWorker";

/** The part of a `Worker` that is used here. */
export type WorkerLike = Pick<Worker, "onmessage" | "onerror" | "postMessage" | "terminate">;

const Answer = Schema.Union([
  Schema.Struct({ type: Schema.Literal("progress"), message: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("result"),
    tags: Schema.Array(Schema.String),
  }),
  Schema.Struct({ type: Schema.Literal("error") }),
]);
const answerFrom = Schema.decodeUnknownOption(Answer);

export class ModelFailed extends Schema.TaggedError<ModelFailed>()("ModelFailed", {
  message: Schema.String,
}) {}

export interface Classifier {
  readonly classify: (request: {
    readonly text: string;
    /** The user's own section types. */
    readonly custom: ReadonlyArray<string>;
  }) => Effect.Effect<ReadonlyArray<string>, ModelFailed>;
  /** Frees what the model takes up. The next text starts it again. */
  readonly stop: Effect.Effect<void>;
}

/** How long the model may be silent, in milliseconds. */
const SILENCE = 120_000;

/**
 * Asks a model that runs in a worker, one text at a time. The worker is made for the
 * first text, not before: making it downloads the model.
 */
export const makeClassifier = Effect.fnUntraced(function* (
  createWorker: () => WorkerLike,
  onProgress: (message: string) => void,
  silence = SILENCE,
): Effect.fn.Return<Classifier, never, Scope.Scope> {
  let worker: WorkerLike | null = null;
  const end = () => {
    worker?.terminate();
    worker = null;
  };
  yield* Effect.addFinalizer(() => Effect.sync(end));

  return {
    stop: Effect.sync(end),
    classify: ({ text, custom }) =>
      Effect.callback<ReadonlyArray<string>, ModelFailed>((resume) => {
        const candidates = candidatesFor(custom);
        const types = new Set(candidates.map(({ type }) => type));
        const current = (worker ??= createWorker());
        let timer: ReturnType<typeof setTimeout> | undefined;
        const release = () => {
          clearTimeout(timer);
          current.onmessage = null;
          current.onerror = null;
        };
        const fail = (message: string) => {
          release();
          // It may still answer the old question, so it cannot be asked another.
          end();
          resume(Effect.fail(new ModelFailed({ message })));
        };
        const expectWord = () => {
          clearTimeout(timer);
          timer = setTimeout(() => fail("The model took too long."), silence);
        };
        const broken = "The model could not be loaded or run. Check your connection.";
        current.onerror = () => fail(broken);
        current.onmessage = ({ data }) => {
          const answer = Option.getOrNull(answerFrom(data));
          if (!answer || answer.type === "error") return fail(broken);
          if (answer.type === "progress") {
            expectWord();
            return onProgress(answer.message);
          }
          if (!answer.tags.every((tag) => types.has(tag))) return fail(broken);
          release();
          resume(Effect.succeed(answer.tags));
        };
        expectWord();
        current.postMessage({ text, candidates } satisfies WorkerRequest);
        return Effect.sync(() => {
          release();
          end();
        });
      }),
  };
});
