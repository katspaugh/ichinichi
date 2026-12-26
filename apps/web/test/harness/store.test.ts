import "fake-indexeddb/auto";
import { describeRecordStore } from "@ichinichi/testing";
import { Effect, Layer } from "effect";
import { layer } from "./store";

let databases = 0;
describeRecordStore(
  "harness, in IndexedDB",
  Layer.unwrap(Effect.sync(() => layer(`test-${++databases}`))),
);
