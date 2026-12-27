import { JournalCrypto, type StoreFull } from "@ichinichi/contracts";
import { Effect } from "effect";
import { pinnedHabits, readOld } from "./list";

type Crypto = JournalCrypto["Service"];
const listOf = (crypto: Crypto) => Effect.provideService(pinnedHabits, JournalCrypto, crypto);

/**
 * Takes the pinned habits along when notes join another journal. The list is sealed
 * for each journal, so the other one could not read it. A list that cannot be read
 * stays as it is, on either side, and does not hold up the notes.
 */
export const carryHabits = Effect.fn("carryHabits")(
  function* (from: Crypto, to: Crypto) {
    const target = yield* listOf(to);
    const mine = yield* (yield* listOf(from)).read;
    const theirs = yield* target.read;
    if (mine === null && theirs === null) return;
    // As they were shown until now, which may have been the list of the current app.
    const all = [...new Set([...(theirs ?? []), ...(mine ?? readOld())])];
    if (all.length === theirs?.length) return;
    yield* target.write(all);
  },
  Effect.catchIf(
    (error): error is Exclude<typeof error, StoreFull> => error._tag !== "StoreFull",
    ({ _tag }) => Effect.logWarning(`Pinned habits stay behind: ${_tag}`),
  ),
);
