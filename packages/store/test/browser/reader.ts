import { Effect } from "effect";
import { RecordStore } from "@ichinichi/contracts";
import { layer } from "../../src/index";

export interface ReadResult {
  readonly cursor: number;
  /** The version of every record, which is the page it came with. */
  readonly pages: ReadonlyArray<number | null>;
}

/** Reports what `writer.ts` left behind. */
const read = Effect.gen(function* () {
  const store = yield* RecordStore;
  const result: ReadResult = {
    cursor: Number(yield* store.cursor),
    pages: (yield* store.list).map((record) => record.incoming?.seq ?? null),
  };
  yield* Effect.sync(() => console.log(JSON.stringify(result)));
});

const database = new URLSearchParams(location.search).get("database") ?? "";
void Effect.runPromise(read.pipe(Effect.provide(layer(database))));
