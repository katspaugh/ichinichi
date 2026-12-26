import { Effect } from "effect";
import { KeyId, RecordId, RecordStore } from "@ichinichi/contracts";
import { layer } from "../../src/index";

/** Stores page after page, each with its cursor, until the tab is killed. */
const write = Effect.gen(function* () {
  const store = yield* RecordStore;
  for (let page = 1; ; page++) {
    const records = Array.from({ length: 20 }, (_, index) => ({
      recordId: RecordId.make(`r${index}`),
      seq: page,
      envelope: {
        v: 1,
        keyId: KeyId.make("k"),
        nonce: Uint8Array.of(index),
        ciphertext: new Uint8Array(5_000).fill(page),
      },
    }));
    yield* store.receive(records, String(page));
    yield* Effect.sync(() => console.log(page));
  }
});

const database = new URLSearchParams(location.search).get("database") ?? "";
void Effect.runPromise(write.pipe(Effect.provide(layer(database))));
