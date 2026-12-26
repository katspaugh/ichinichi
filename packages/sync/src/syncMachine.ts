import type { Deferred } from "effect";
import type { BlobId, RecordId, StoreError } from "@ichinichi/contracts";
import type { Command, Machine, Step } from "@ichinichi/machine";

/** Something the last round could not do. The data stays on this device. */
export type SyncProblem =
  /** The server refused it. `item` is null when it refused a pull. */
  | { readonly _tag: "Refused"; readonly item: RecordId | BlobId | null; readonly message: string }
  /** Sending it failed in several rounds while other requests worked. */
  | { readonly _tag: "KeepsFailing"; readonly item: RecordId | BlobId }
  /** The server has no record, or only an older one, where it had accepted a newer one. */
  | { readonly _tag: "LostByServer"; readonly item: RecordId }
  /** The server's version waits to be merged, but the journal could not open it. */
  | { readonly _tag: "Unmerged"; readonly item: RecordId }
  /** What this device stored cannot be understood any more. */
  | { readonly _tag: "Damaged"; readonly item: string }
  | { readonly _tag: "StoreFailed"; readonly error: StoreError }
  /** A bug. Details are in the log. */
  | { readonly _tag: "Crashed" };

/** Errors that no retry can cure: the user must reload, or close another tab. */
export type StoreClosed = Extract<StoreError, { _tag: "StoreOutdated" | "StoreBlocked" }>;

export type SyncState =
  /** Another tab does the syncing, or the lock cannot be had. */
  | { readonly _tag: "Standby" }
  /**
   * Everything is in step only if there are no problems. `unsynced` counts the notes
   * known to be behind. There may be more if the round broke off, as after `Crashed`.
   */
  | {
      readonly _tag: "Idle";
      readonly problems: ReadonlyArray<SyncProblem>;
      readonly unsynced: number;
    }
  /** `again`: something changed meanwhile, so another round follows. */
  | { readonly _tag: "Syncing"; readonly again: boolean; readonly failures: number }
  /** No connection. `failures` rounds in a row have failed. */
  | { readonly _tag: "Waiting"; readonly failures: number }
  /** The session ended. Request a sync after signing in. */
  | { readonly _tag: "SignedOut" }
  /** The local storage cannot be used until the user acts on `error`. */
  | { readonly _tag: "Stopped"; readonly error: StoreClosed };

export type RoundOutcome =
  | {
      readonly _tag: "Done";
      readonly problems: ReadonlyArray<SyncProblem>;
      readonly unsynced: number;
    }
  | { readonly _tag: "StoreClosed"; readonly error: StoreClosed }
  | { readonly _tag: "Offline" }
  | { readonly _tag: "Unauthorized" };

export type SyncEvent =
  | { readonly _tag: "LockAcquired" }
  /** By the user or the app. `receipt` completes once the request has taken effect. */
  | { readonly _tag: "Requested"; readonly receipt?: Deferred.Deferred<void> }
  /** This device has something to send. */
  | { readonly _tag: "LocalChange" }
  /** The server hinted that it has something new. */
  | { readonly _tag: "RemoteChange" }
  | { readonly _tag: "TimerFired" }
  | { readonly _tag: "RoundFinished"; readonly outcome: RoundOutcome };

export type SyncCommand = Command &
  (
    | { readonly _tag: "AcquireLock" }
    | { readonly _tag: "RunRound" }
    /** Until the next look at the server, or the next try after `failures` failures. */
    | { readonly _tag: "StartTimer"; readonly failures: number }
    | { readonly _tag: "Confirm"; readonly receipt: Deferred.Deferred<void> }
  );

const startRound = (failures: number): Step<SyncState, SyncCommand> => [
  { _tag: "Syncing", again: false, failures },
  [{ _tag: "RunRound", key: "round" }],
];

const startTimer = (failures: number): SyncCommand => ({
  _tag: "StartTimer",
  key: "timer",
  failures,
});

function finishRound(again: boolean, failures: number, outcome: RoundOutcome): Step<SyncState, SyncCommand> {
  switch (outcome._tag) {
    case "Done":
      return again
        ? startRound(0)
        : [
            { _tag: "Idle", problems: outcome.problems, unsynced: outcome.unsynced },
            [startTimer(0)],
          ];
    case "Offline":
      return [{ _tag: "Waiting", failures: failures + 1 }, [startTimer(failures + 1)]];
    case "Unauthorized":
      return [{ _tag: "SignedOut" }];
    case "StoreClosed":
      return [{ _tag: "Stopped", error: outcome.error }];
  }
}

/** A reason to sync now. A late timer means nothing outside the states that wait for one. */
function wake(
  state: SyncState,
  reason: "Requested" | "LocalChange" | "RemoteChange" | "TimerFired",
): Step<SyncState, SyncCommand> {
  switch (state._tag) {
    case "Standby":
      return [state];
    case "Idle":
      return startRound(0);
    case "Syncing":
      return [reason === "TimerFired" || state.again ? state : { ...state, again: true }];
    case "Waiting":
      return reason === "LocalChange" ? [state] : startRound(state.failures);
    case "SignedOut":
    case "Stopped":
      return reason === "Requested" ? startRound(0) : [state];
  }
}

export const syncMachine: Machine<SyncState, SyncEvent, SyncCommand> = {
  initial: [{ _tag: "Standby" }, [{ _tag: "AcquireLock" }]],
  transition(state, event) {
    switch (event._tag) {
      case "LockAcquired":
        return state._tag === "Standby" ? startRound(0) : [state];
      case "RoundFinished":
        return state._tag === "Syncing"
          ? finishRound(state.again, state.failures, event.outcome)
          : [state];
      case "Requested": {
        const [next, commands = []] = wake(state, event._tag);
        return event.receipt
          ? [next, [...commands, { _tag: "Confirm", receipt: event.receipt }]]
          : [next, commands];
      }
      default:
        return wake(state, event._tag);
    }
  },
};
