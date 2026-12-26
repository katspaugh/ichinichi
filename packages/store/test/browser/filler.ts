import { Effect, Exit, Cause, Option } from "effect";
import { BlobId, BlobStore, KeyId } from "@ichinichi/contracts";
import { layer } from "../../src/index";

const SIZE = 4 * 1024 * 1024;

export interface FillResult {
  readonly error: string;
  /** Blobs the store said it has stored. */
  readonly stored: number;
  readonly pending: number;
  /** How many of those can be read back whole. */
  readonly readable: number;
  /** Whether the blob that did not fit left no trace. */
  readonly restIsGone: boolean;
}

/** Random, because browsers compress what they store. */
function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  for (let start = 0; start < length; start += 65_536) {
    crypto.getRandomValues(bytes.subarray(start, start + 65_536));
  }
  return bytes;
}

const idOf = (index: number) => BlobId.make(`b${index}`);

/** Stores images until there is no room left. */
const fill = Effect.gen(function* () {
  const store = yield* BlobStore;
  const image = {
    v: 1,
    keyId: KeyId.make("k"),
    nonce: Uint8Array.of(1),
    ciphertext: randomBytes(SIZE),
  };
  let stored = 0;
  let error = "none";
  while (stored < 30 && error === "none") {
    const exit = yield* Effect.exit(store.put(idOf(stored), image, false));
    if (Exit.isSuccess(exit)) stored++;
    else error = Option.getOrThrow(Cause.findErrorOption(exit.cause))._tag;
  }
  let readable = 0;
  for (let index = 0; index < stored; index++) {
    if ((yield* store.get(idOf(index)))?.ciphertext.length === SIZE) readable++;
  }
  const result: FillResult = {
    error,
    stored,
    pending: (yield* store.listPending).length,
    readable,
    restIsGone: (yield* store.get(idOf(stored))) === null,
  };
  console.log(JSON.stringify(result));
});

const database = new URLSearchParams(location.search).get("database") ?? "";
void Effect.runPromise(fill.pipe(Effect.provide(layer(database))));
