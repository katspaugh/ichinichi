import { StoreBlocked, StoreFull, StoreOutdated } from "@ichinichi/contracts";
import { RecordId } from "@ichinichi/contracts";
import type { SyncProblem, SyncState } from "@ichinichi/sync";
import { describe, expect, it } from "vitest";
import { describe as say, isInOrder } from "../../../src/features/account/indicator";
import type { Scene } from "../../../src/features/account/machine";

const item = RecordId.make("r");
const linked: Scene = {
  _tag: "Linked",
  account: { id: "user-1", email: "ann@example.org" },
  task: null,
};
const about = (sync: SyncState | null) => say({ scene: linked, sync, isOpen: false, left: 0 })!;

const problems: Record<SyncProblem["_tag"], SyncProblem> = {
  Refused: { _tag: "Refused", item, message: "no" },
  KeepsFailing: { _tag: "KeepsFailing", item },
  LostByServer: { _tag: "LostByServer", item },
  Unmerged: { _tag: "Unmerged", item },
  Damaged: { _tag: "Damaged", item },
  StoreFailed: { _tag: "StoreFailed", error: new StoreFull() },
  Crashed: { _tag: "Crashed" },
};
const idle = (list: ReadonlyArray<SyncProblem>, unsynced = 0): SyncState => ({
  _tag: "Idle",
  problems: list,
  unsynced,
});

const unfinished: ReadonlyArray<SyncState | null> = [
  null,
  { _tag: "Standby" },
  { _tag: "Syncing", again: false, failures: 0 },
  { _tag: "Waiting", failures: 3 },
  { _tag: "SignedOut" },
  { _tag: "Stopped", error: new StoreOutdated() },
  { _tag: "Stopped", error: new StoreBlocked() },
  idle([], 1),
  idle([], 7),
  ...Object.values(problems).flatMap((problem) => [idle([problem]), idle([problem], 2)]),
];

describe("the sync indicator", () => {
  it("says that all is synced only when it is", () => {
    expect(about(idle([]))).toMatchObject({ label: "Synced", tone: "Good" });
    for (const sync of unfinished) {
      const { label, tone, detail } = about(sync);
      expect(isInOrder(sync)).toBe(false);
      expect(tone).not.toBe("Good");
      expect(`${label} ${detail}`).not.toMatch(/\bSynced\b|All your notes are/);
    }
  });

  it("tells what to do about every problem", () => {
    const does = /reload|edit|connection|free|keep|kept|copy/i;
    for (const problem of Object.values(problems)) expect(about(idle([problem])).detail).toMatch(does);
  });

  it("counts notes that are behind, and says the same thing only once", () => {
    expect(about(idle([], 1)).detail).toMatch(/^1 note is not synced yet/);
    const twice = about(idle([problems.Refused, problems.Refused], 2)).detail;
    expect(twice).toMatch(/^2 notes are not synced yet/);
    expect(twice.match(/refused/g)).toHaveLength(1);
  });

  it("shows no words of the server, which might quote something", () => {
    expect(about(idle([{ _tag: "Refused", item, message: "secret words" }])).detail).not.toContain(
      "secret words",
    );
  });
});
