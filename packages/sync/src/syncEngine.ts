import {
  Context,
  Deferred,
  Duration,
  Effect,
  Layer,
  Option,
  Random,
  Schedule,
  Scope,
  Stream,
  SubscriptionRef,
} from "effect";
import {
  BlobStore,
  Offline,
  RecordStore,
  RemoteJournal,
  sameEnvelope,
  type RecordId,
  type SyncPermit,
} from "@ichinichi/contracts";
import { spawn, type Actor } from "@ichinichi/machine";
import { makeRound } from "./round";
import { SyncLock } from "./syncLock";
import { syncMachine, type SyncCommand, type SyncEvent, type SyncState } from "./syncMachine";

/** Hints from the server can get lost, so look for changes this often anyway. */
const POLL = Duration.minutes(5);
/** Without a keystroke for this long, what was written is sent. */
const PAUSE = Duration.seconds(3);
/** Whoever types without a pause still has this much at most on one device only. */
const LIMIT = Duration.seconds(30);

/** Keeps this device and the server in step, for as long as the layer lives. */
export class SyncEngine extends Context.Service<
  SyncEngine,
  {
    readonly status: SubscriptionRef.SubscriptionRef<SyncState>;
    /**
     * Sync without waiting for a timer, for example after signing in, coming back
     * online or returning to the app. Ends when what was written before has had its
     * turn, whether that worked or not; `status` tells. In standby it does nothing.
     */
    readonly syncNow: Effect.Effect<void>;
  }
>()("@ichinichi/sync/SyncEngine") {}

/** Doubles with every failure. The random part keeps devices from retrying together. */
const delayAfter = (failures: number) =>
  Effect.map(Random.nextBetween(0.5, 1), (part) =>
    failures === 0
      ? POLL
      : Duration.times(
          Duration.min(Duration.seconds(2 ** Math.min(failures, 20)), POLL),
          part,
        ),
  );

const LOCK_RETRY = Duration.minutes(1);

const make = Effect.fnUntraced(function* ({ journalId }: SyncPermit) {
  const records = yield* RecordStore;
  const remote = yield* RemoteJournal;
  const lock = yield* SyncLock;
  const scope = yield* Effect.scope;
  const { round, unmerged } = yield* makeRound(journalId);
  const started = yield* Deferred.make<Actor<SyncState, SyncEvent>>();
  const send = (event: SyncEvent) =>
    Effect.flatMap(Deferred.await(started), (actor) => actor.send(event));

  /**
   * The engine's own writes also raise change events, but leave nothing to do. A
   * record reported as unmerged needs a look once it is merged.
   */
  const needsRound = (recordId: RecordId) =>
    Effect.map(records.get(recordId), (record) => {
      if (!record?.local || record.incoming) return false;
      const isPending = !sameEnvelope(record.local, record.base?.envelope ?? null);
      return isPending || unmerged.has(recordId);
    });

  // Before the first round, so no edit falls between the two.
  yield* records.changes.pipe(
    Stream.runForEach((recordId) =>
      needsRound(recordId).pipe(
        // The round will meet the same store and report what is wrong with it.
        Effect.catch(() => Effect.succeed(true)),
        Effect.flatMap((changed) => (changed ? send({ _tag: "LocalChange" }) : Effect.void)),
      ),
    ),
    Effect.forkScoped({ startImmediately: true }),
  );

  const run = (command: SyncCommand): Effect.Effect<SyncEvent | void> => {
    switch (command._tag) {
      case "AcquireLock":
        // Without the lock another engine may be at work, so a bug in it must not let
        // this one start.
        return lock.held.pipe(
          Scope.provide(scope),
          Effect.tapCause((cause) => Effect.logError("No sync lock", cause)),
          Effect.sandbox,
          Effect.retry(Schedule.spaced(LOCK_RETRY)),
          Effect.orDie,
          Effect.as({ _tag: "LockAcquired" } as const),
        );
      case "RunRound":
        return Effect.map(round, (outcome) => ({ _tag: "RoundFinished", outcome }) as const);
      case "StartTimer":
        return Effect.flatMap(delayAfter(command.failures), Effect.sleep).pipe(
          Effect.as({ _tag: "TimerFired" } as const),
        );
      case "AwaitPause":
        return Effect.as(Effect.sleep(PAUSE), { _tag: "TimerFired" } as const);
      case "StartLimit":
        return Effect.as(Effect.sleep(LIMIT), { _tag: "LimitReached" } as const);
      case "Confirm":
        return Effect.asVoid(Deferred.succeed(command.receipt, undefined));
    }
  };

  const actor = yield* spawn(syncMachine, {
    run: (command) =>
      Effect.tapCause(run(command), (cause) => Effect.logError("Sync crashed", command._tag, cause)),
    onCrash: ({ _tag }): SyncEvent => {
      switch (_tag) {
        case "RunRound":
          return {
            _tag: "RoundFinished",
            outcome: { _tag: "Done", problems: [{ _tag: "Crashed" }], unsynced: 0 },
          };
        default:
          return { _tag: "TimerFired" };
      }
    },
  });
  yield* Deferred.succeed(started, actor);

  const hints = remote.changes(journalId).pipe(
    Stream.concat(Stream.fail(new Offline())),
    Stream.retry(
      Schedule.jittered(Schedule.min([Schedule.exponential("2 seconds"), Schedule.spaced("1 minute")])),
    ),
  );
  yield* SubscriptionRef.changes(actor.state).pipe(
    Stream.map(({ _tag }) => ["Idle", "Pending", "Syncing", "Waiting"].includes(_tag)),
    Stream.changes,
    Stream.switchMap((active) => (active ? hints : Stream.empty)),
    Stream.runForEach(() => send({ _tag: "RemoteChange" })),
    Effect.forkScoped,
  );

  const syncNow = Effect.gen(function* () {
    const receipt = yield* Deferred.make<void>();
    yield* send({ _tag: "Requested", receipt });
    yield* Deferred.await(receipt);
    const reached = yield* SubscriptionRef.changes(actor.state).pipe(
      Stream.filter(({ _tag }) => _tag !== "Syncing"),
      Stream.runHead,
    );
    return Option.exists(reached, ({ _tag }) => _tag === "Pending");
  }).pipe(
    // Something was written meanwhile. Once more is enough: whoever goes on typing would
    // otherwise keep this going, letter by letter.
    Effect.repeat({ while: (isLeft) => isLeft, times: 1 }),
    Effect.asVoid,
  );

  return SyncEngine.of({ status: actor.state, syncNow });
});

/** Needs a permit, so nothing is sent before the user has saved the recovery key. */
export const layer = (
  permit: SyncPermit,
): Layer.Layer<SyncEngine, never, RecordStore | BlobStore | RemoteJournal | SyncLock> =>
  Layer.effect(SyncEngine, make(permit));
