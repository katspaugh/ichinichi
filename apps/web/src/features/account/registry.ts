import { JournalId, StoreDamaged, StoreFull, StoreOutdated, StoreUnavailable, type StoreError } from "@ichinichi/contracts";
import { Context, Effect, Layer, Option, PubSub, Schema, Stream, SubscriptionRef } from "effect";

/** Whose journal it is. The email only fills in the sign-in form. */
export const Account = Schema.Struct({ id: Schema.NonEmptyString, email: Schema.String });
export type Account = typeof Account.Type;

const JournalInfo = Schema.Struct({
  id: JournalId,
  /** Null while it belongs to nobody but this device. Set before the server hears of it. */
  account: Schema.NullOr(Account),
  /** The journal that shows its notes now. */
  joinedTo: Schema.NullOr(JournalId),
  /** The revision of each record that has been copied to `joinedTo`. */
  copied: Schema.Record(Schema.String, Schema.Int),
});
export type JournalInfo = typeof JournalInfo.Type;

/** Which journals this device has. Each has a database of its own, and none is ever deleted. */
export const Registry = Schema.Struct({
  /** The one the app shows. Null makes the next start open a new one. */
  active: Schema.NullOr(JournalId),
  journals: Schema.Array(JournalInfo),
});
export type Registry = typeof Registry.Type;

export const emptyRegistry: Registry = { active: null, journals: [] };

export const infoOf = (registry: Registry, id: JournalId): JournalInfo =>
  registry.journals.find((journal) => journal.id === id) ?? {
    id,
    account: null,
    joinedTo: null,
    copied: {},
  };

/** The registry with something changed about one journal, which is added if it is new. */
export const withInfo = (
  registry: Registry,
  id: JournalId,
  change: Partial<Omit<JournalInfo, "id">>,
): Registry => {
  const next = { ...infoOf(registry, id), ...change };
  return {
    ...registry,
    journals: registry.journals.some((journal) => journal.id === id)
      ? registry.journals.map((journal) => (journal.id === id ? next : journal))
      : [...registry.journals, next],
  };
};

export class DeviceRegistry extends Context.Service<
  DeviceRegistry,
  {
    readonly read: Effect.Effect<Registry, StoreError>;
    /** One atomic step for all tabs. Returns what is stored now. */
    change(change: (registry: Registry) => Registry): Effect.Effect<Registry, StoreError>;
    /** A hint that another tab changed it. May be missed by a sleeping tab. */
    readonly changes: Stream.Stream<void>;
  }
>()("@ichinichi/web/DeviceRegistry") {}

/** The journal belongs to another account, so its notes may not go to this one. */
export class OwnedByOther extends Schema.TaggedError<OwnedByOther>()("OwnedByOther", {}) {}

/**
 * Gives a journal to an account, before any of its notes leave this device or join
 * others. One that somebody has already keeps its owner.
 */
export const claim = Effect.fnUntraced(function* (id: JournalId, account: Account) {
  const registry = yield* DeviceRegistry;
  const now = yield* registry.change((before) =>
    infoOf(before, id).account ? before : withInfo(before, id, { account }),
  );
  if (infoOf(now, id).account?.id !== account.id) return yield* new OwnedByOther();
});

/** Unlike any name of the current app or of `@ichinichi/store`. */
const DATABASE = "journals-of-this-device";
const STORE = "registry";
const KEY = "registry";

const decode = Schema.decodeUnknownOption(Registry);

function parse(value: unknown): Registry {
  if (value === undefined) return emptyRegistry;
  return Option.getOrThrowWith(decode(value), () => new StoreDamaged({ id: KEY }));
}

function toStoreError(cause: unknown): StoreError {
  if (cause instanceof StoreDamaged) return cause;
  const name = cause instanceof DOMException ? cause.name : "";
  if (name === "QuotaExceededError") return new StoreFull();
  if (name === "VersionError") return new StoreOutdated();
  return new StoreUnavailable({ cause });
}

const open = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => void request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

/** Reads, and writes what `change` returns in the same transaction. */
async function transact(change?: (registry: Registry) => Registry): Promise<Registry> {
  const database = await open();
  try {
    return await new Promise((resolve, reject) => {
      const mode = change ? "readwrite" : "readonly";
      const transaction = database.transaction(STORE, mode, { durability: "strict" });
      const store = transaction.objectStore(STORE);
      const request = store.get(KEY);
      let result = emptyRegistry;
      let failure: unknown;
      request.onsuccess = () => {
        try {
          const stored = parse(request.result);
          result = change ? change(stored) : stored;
          if (result !== stored) store.put(result, KEY);
        } catch (cause) {
          failure = cause;
          transaction.abort();
        }
      };
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(failure ?? transaction.error);
    });
  } finally {
    database.close();
  }
}

const run = (change?: (registry: Registry) => Registry) =>
  Effect.tryPromise({ try: () => transact(change), catch: toStoreError });

export const layer = Layer.effect(
  DeviceRegistry,
  Effect.gen(function* () {
    const bus = yield* PubSub.unbounded<void>();
    const channel = yield* Effect.acquireRelease(
      Effect.sync(() => new BroadcastChannel(DATABASE)),
      (tabs) => Effect.sync(() => tabs.close()),
    );
    channel.onmessage = () => void PubSub.publishUnsafe(bus, undefined);
    return DeviceRegistry.of({
      read: run(),
      change: (change) =>
        Effect.tap(run(change), () => Effect.sync(() => channel.postMessage("changed"))),
      changes: Stream.fromPubSub(bus),
    });
  }),
);

/** For tests. Every service made from one `ref` acts as a tab of the same device. */
export const inMemory = (ref: SubscriptionRef.SubscriptionRef<Registry>): DeviceRegistry["Service"] => ({
  read: SubscriptionRef.get(ref),
  change: (change) => SubscriptionRef.updateAndGet(ref, change),
  changes: SubscriptionRef.changes(ref).pipe(
    Stream.drop(1),
    Stream.map(() => undefined),
  ),
});
