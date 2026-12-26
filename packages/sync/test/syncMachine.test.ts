import { describe, expect, it } from "vitest";
import { syncMachine, type SyncCommand, type SyncEvent, type SyncState } from "../src/index";

const idle: SyncState = { _tag: "Idle", problems: [] };
const syncing: SyncState = { _tag: "Syncing", again: false, failures: 0 };
const waiting: SyncState = { _tag: "Waiting", failures: 1 };
const standby: SyncState = { _tag: "Standby" };
const signedOut: SyncState = { _tag: "SignedOut" };
const problem = { _tag: "Refused", item: null, message: "no" } as const;

const finished = (outcome: Extract<SyncEvent, { _tag: "RoundFinished" }>["outcome"]): SyncEvent => ({
  _tag: "RoundFinished",
  outcome,
});
const tags = (commands: ReadonlyArray<SyncCommand> = []) => commands.map(({ _tag }) => _tag);
const step = (state: SyncState, event: SyncEvent) => {
  const [next, commands] = syncMachine.transition(state, event);
  return [next, tags(commands)] as const;
};

describe("syncMachine", () => {
  it("does nothing until this tab holds the lock", () => {
    expect(syncMachine.initial[0]).toEqual(standby);
    expect(tags(syncMachine.initial[1])).toEqual(["AcquireLock"]);
    for (const _tag of ["LocalChange", "RemoteChange", "TimerFired", "Requested"] as const) {
      expect(step(standby, { _tag })).toEqual([standby, []]);
    }
  });

  it("starts a round as soon as it has the lock", () => {
    expect(step(standby, { _tag: "LockAcquired" })).toEqual([syncing, ["RunRound"]]);
  });

  it.each(["LocalChange", "RemoteChange", "TimerFired", "Requested"] as const)(
    "starts a round when idle on %s",
    (_tag) => expect(step(idle, { _tag })).toEqual([syncing, ["RunRound"]]),
  );

  it.each(["LocalChange", "RemoteChange", "Requested"] as const)(
    "runs one more round for %s during a round, never two at once",
    (_tag) => {
      const [next, commands] = step(syncing, { _tag });
      expect([next, commands]).toEqual([{ ...syncing, again: true }, []]);
      expect(step(next, { _tag })).toEqual([next, []]);
      expect(step(next, finished({ _tag: "Done", problems: [] }))).toEqual([syncing, ["RunRound"]]);
    },
  );

  it("ignores a timer that fires during a round", () => {
    expect(step(syncing, { _tag: "TimerFired" })).toEqual([syncing, []]);
  });

  it("looks for remote changes later when a round is done, and shows its problems", () => {
    expect(syncMachine.transition(syncing, finished({ _tag: "Done", problems: [problem] }))).toEqual([
      { _tag: "Idle", problems: [problem] },
      [{ _tag: "StartTimer", key: "timer", failures: 0 }],
    ]);
  });

  it("backs off further with every failure, and starts over after a success", () => {
    const [once, first] = syncMachine.transition(syncing, finished({ _tag: "Offline" }));
    expect(once).toEqual({ _tag: "Waiting", failures: 1 });
    expect(first).toEqual([{ _tag: "StartTimer", key: "timer", failures: 1 }]);
    const [again] = syncMachine.transition(once, { _tag: "TimerFired" });
    expect(again).toEqual({ ...syncing, failures: 1 });
    const [twice, second] = syncMachine.transition(again, finished({ _tag: "Offline" }));
    expect(twice).toEqual({ _tag: "Waiting", failures: 2 });
    expect(second).toEqual([{ _tag: "StartTimer", key: "timer", failures: 2 }]);
    const [back] = syncMachine.transition(again, finished({ _tag: "Done", problems: [] }));
    expect(back).toEqual(idle);
  });

  it("does not let typing cut a back-off short, but a request or a sign of life does", () => {
    expect(step(waiting, { _tag: "LocalChange" })).toEqual([waiting, []]);
    for (const _tag of ["Requested", "RemoteChange", "TimerFired"] as const) {
      expect(step(waiting, { _tag })).toEqual([{ ...syncing, failures: 1 }, ["RunRound"]]);
    }
  });

  it("waits out the back-off even if something changed during the failed round", () => {
    const [state] = step(syncing, { _tag: "LocalChange" });
    expect(step(state, finished({ _tag: "Offline" }))).toEqual([waiting, ["StartTimer"]]);
  });

  it("stops when signed out, until asked", () => {
    expect(step(syncing, finished({ _tag: "Unauthorized" }))).toEqual([signedOut, []]);
    for (const _tag of ["LocalChange", "RemoteChange", "TimerFired"] as const) {
      expect(step(signedOut, { _tag })).toEqual([signedOut, []]);
    }
    expect(step(signedOut, { _tag: "Requested" })).toEqual([syncing, ["RunRound"]]);
  });

  it.each([idle, syncing, waiting, signedOut])("steps back when another tab takes over: $_tag", (state) => {
    expect(step(state, { _tag: "LockLost" })).toEqual([standby, ["AcquireLock"]]);
  });

  it("ignores results and timers that arrive too late", () => {
    for (const state of [standby, idle, waiting, signedOut]) {
      expect(step(state, finished({ _tag: "Offline" }))).toEqual([state, []]);
    }
    expect(step(syncing, { _tag: "LockAcquired" })).toEqual([syncing, []]);
  });
});
