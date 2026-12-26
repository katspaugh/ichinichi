import { Effect } from "effect";
import { JournalId } from "@ichinichi/contracts";
import {
  describeBlobStore,
  describeRecordStore,
  describeRemoteJournal,
  makeMemoryServer,
  MemoryBlobStore,
  MemoryRecordStore,
} from "../src/index";

describeRecordStore("in memory", MemoryRecordStore.layer);

describeBlobStore("in memory", MemoryBlobStore.layer);

describeRemoteJournal(
  "in memory",
  Effect.map(makeMemoryServer, ({ remote }) => ({
    a: remote,
    b: remote,
    journalId: JournalId.make("journal"),
  })),
);
