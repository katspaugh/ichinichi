import {
  BlobStore,
  JournalCrypto,
  JournalId,
  RecordStore,
  StoreDamaged,
  StoreOutdated,
  type StoreError,
} from "@ichinichi/contracts";
import {
  createDeviceKey,
  createJournalKey,
  KeySlot,
  layer as cryptoLayer,
  SyncReceipt,
  unwrapForDevice,
  wrapForDevice,
  type JournalKey,
} from "@ichinichi/crypto";
import { Journal, layer as journalLayer } from "@ichinichi/journal";
import { KeyStore, layer as storeLayer } from "@ichinichi/store";
import { Context, Effect, Layer, Schema, type Scope } from "effect";
import { DeviceRegistry, layer as registryLayer, withInfo } from "./registry";

/** A journal whose key is on this device. */
export interface OpenJournal {
  readonly id: JournalId;
  readonly key: JournalKey;
  readonly records: RecordStore["Service"];
  readonly blobs: BlobStore["Service"];
  readonly keys: KeyStore["Service"];
  readonly crypto: JournalCrypto["Service"];
  /** Proof that the recovery key was confirmed. Null if there is none that can be read. */
  readonly receipt: Effect.Effect<SyncReceipt | null, StoreError>;
}

export type Stores = RecordStore | BlobStore | KeyStore;

const toSlot = Schema.encodeSync(Schema.toCodecJson(KeySlot));
const decodeSlot = Schema.decodeUnknownEffect(Schema.toCodecJson(KeySlot));
export const toReceipt = Schema.encodeSync(Schema.toCodecJson(SyncReceipt));
export const decodeReceipt = Schema.decodeUnknownOption(Schema.toCodecJson(SyncReceipt));

/**
 * Builds a layer apart from all others. The usual sharing of layers would hand out
 * the stores of the first journal when a second one is opened.
 */
export const buildApart = <A, E, R>(layer: Layer.Layer<A, E, R>) =>
  Effect.gen(function* () {
    const memo = yield* Layer.makeMemoMap;
    return yield* Layer.buildWithMemoMap(layer, memo, yield* Effect.scope);
  });

const damagedKeys = () => new StoreDamaged({ id: "keys" });

const openWith = Effect.fnUntraced(function* (stores: Context.Context<Stores>, id: JournalId) {
  const keys = Context.get(stores, KeyStore);
  const stored = yield* keys.load;
  if (!stored) return null;
  if (stored.journalId !== id) return yield* damagedKeys();
  const slot = yield* Effect.mapError(decodeSlot(stored.wrappedKey), damagedKeys);
  const key = yield* unwrapForDevice(slot, stored.deviceKey).pipe(
    Effect.catchTags({
      NewerSlotFormat: () => Effect.fail<StoreError>(new StoreOutdated()),
      WrongSecret: () => Effect.fail<StoreError>(damagedKeys()),
    }),
  );
  const crypto = Context.get(yield* buildApart(cryptoLayer(id, key)), JournalCrypto);
  const receipt = Effect.map(keys.load, (now) => {
    const decoded = decodeReceipt(now?.receipt);
    return decoded._tag === "Some" ? decoded.value : null;
  });
  return {
    id,
    key,
    keys,
    crypto,
    receipt,
    records: Context.get(stores, RecordStore),
    blobs: Context.get(stores, BlobStore),
  } satisfies OpenJournal;
});

/** Opens the journals of this device. Each has its own database, so none can replace another. */
export class DeviceJournals extends Context.Service<
  DeviceJournals,
  {
    /** Null if this device has no key for it. */
    open(id: JournalId): Effect.Effect<OpenJournal | null, StoreError, Scope.Scope>;
    /** Makes its database, or completes one that was left half made. */
    create(
      id: JournalId,
      key: JournalKey,
      receipt: SyncReceipt | null,
    ): Effect.Effect<OpenJournal, StoreError, Scope.Scope>;
  }
>()("@ichinichi/web/DeviceJournals") {
  static readonly make = (stores: (id: JournalId) => Layer.Layer<Stores, StoreError>) => {
    const connect = (id: JournalId) => buildApart(stores(id));
    return DeviceJournals.of({
      open: (id) => Effect.flatMap(connect(id), (context) => openWith(context, id)),
      create: Effect.fnUntraced(function* (id, key, receipt) {
        const context = yield* connect(id);
        const keys = Context.get(context, KeyStore);
        const deviceKey = yield* createDeviceKey;
        const kept = yield* keys.saveFirst({
          journalId: id,
          deviceKey,
          wrappedKey: toSlot(yield* wrapForDevice(key, deviceKey)),
          receipt: receipt && toReceipt(receipt),
        });
        // The newer one counts: an old receipt may be damaged.
        if (receipt && kept.deviceKey !== deviceKey) yield* keys.saveReceipt(toReceipt(receipt));
        return (yield* openWith(context, id)) ?? (yield* damagedKeys());
      }),
    });
  };

  static readonly layer = Layer.succeed(
    DeviceJournals,
    DeviceJournals.make((id) => storeLayer(`journal-${id}`)),
  );
}

/** Reads and writes notes of a journal that need not be the one on screen. */
export const notesOf = ({ records, crypto }: OpenJournal) =>
  buildApart(
    journalLayer.pipe(
      Layer.provide(
        Layer.mergeAll(Layer.succeed(RecordStore, records), Layer.succeed(JournalCrypto, crypto)),
      ),
    ),
  ).pipe(Effect.map(Context.get(Journal)));

/** The server takes nothing but a UUID. */
export const newJournalId = Effect.sync(() => JournalId.make(crypto.randomUUID()));

/** The journal to show. The first start makes one, and so does the start after signing out. */
export const openActive = Effect.gen(function* () {
  const registry = yield* DeviceRegistry;
  const journals = yield* DeviceJournals;
  for (;;) {
    const { active } = yield* registry.read;
    const known = active && (yield* journals.open(active));
    if (known) return known;
    // The keys come first: a registry must never name a journal that cannot be opened.
    const id = yield* newJournalId;
    yield* Effect.scoped(journals.create(id, yield* createJournalKey, null));
    // Another tab may have been faster. Then its journal is the one.
    yield* registry.change((now) =>
      now.active === active ? { ...withInfo(now, id, {}), active: id } : now,
    );
  }
});

/** The journal on screen. Another one needs a reload of the page. */
export class ActiveJournal extends Context.Service<ActiveJournal, OpenJournal>()(
  "@ichinichi/web/ActiveJournal",
) {}

/** Everything the app needs to keep notes, for the journal that this device shows. */
export const activeJournalLayer = Layer.effectContext(
  Effect.map(openActive, (journal) =>
    Context.make(ActiveJournal, journal).pipe(
      Context.add(RecordStore, journal.records),
      Context.add(BlobStore, journal.blobs),
      Context.add(JournalCrypto, journal.crypto),
    ),
  ),
);

/**
 * The journals of this device, and the open one with its notes, images and keys. The
 * account decides which one is open. Opening another needs a reload.
 */
export const storage = activeJournalLayer.pipe(
  Layer.provideMerge(Layer.mergeAll(DeviceJournals.layer, registryLayer)),
);
