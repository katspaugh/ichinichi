import { Effect } from "effect";
import { JournalId } from "@ichinichi/contracts";
import {
  describeRecordStore,
  describeRemoteJournal,
  makeMemoryServer,
  MemoryRecordStore,
} from "../src/index";

describeRecordStore("in memory", MemoryRecordStore.layer);

describeRemoteJournal(
  "in memory",
  Effect.map(makeMemoryServer, ({ remote }) => ({
    a: remote,
    b: remote,
    journalId: JournalId.make("journal"),
  })),
);
