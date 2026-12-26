import { StoreUnavailable } from "@ichinichi/contracts";
import { Effect, Layer } from "effect";
import { features } from "./app/features";
import type { StorageLayer } from "./app/layer";
import { start } from "./app/start";

/**
 * Until `@ichinichi/store` and `@ichinichi/crypto` are merged there is nowhere
 * safe to keep notes, so a build says that it cannot start. `yarn dev` uses the
 * test harness instead.
 */
const storage: StorageLayer = Layer.unwrap(
  Effect.fail(new StoreUnavailable({ cause: "No storage in this build yet" })),
);

const element = document.getElementById("root");
if (element) void start(element, storage, features);
