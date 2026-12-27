import type { BlobStore, JournalCrypto, RecordStore, StoreError } from "@ichinichi/contracts";
import { Journal, layer as journalLayer } from "@ichinichi/journal";
import { Effect, Layer } from "effect";
import type { ActiveJournal, DeviceJournals, DeviceRegistry } from "../features/account";
import { Calendar } from "../features/calendar";
import { Editors } from "../features/editor";
import { Navigation } from "../features/navigation";
import { Notices } from "../features/notices";
import { Preferences } from "../features/preferences";
import { Dialogs } from "../platform/dialogs";
import { RemoteImages } from "../platform/remoteImages";
import { Today } from "../platform/today";
import type { Feature } from "../ui/feature";

/** Where sealed notes and images are kept, what seals them, and which journal is open. */
export type Storage =
  | RecordStore
  | BlobStore
  | JournalCrypto
  | ActiveJournal
  | DeviceJournals
  | DeviceRegistry;

/** Everything the app runs on, except where notes are stored. */
export function appLayer(features: ReadonlyArray<Feature>) {
  const extra = features.flatMap(({ name, layer }) =>
    layer
      ? [
          Layer.catchCause(layer, (cause) =>
            Layer.effectDiscard(Effect.logError(`The feature "${name}" cannot start`, cause)),
          ),
        ]
      : [],
  );
  // Runs last, when everyone who listens to the journal has subscribed.
  const absorb = Layer.effectDiscard(Effect.flatMap(Journal, (journal) => journal.absorb));
  return absorb.pipe(
    Layer.provideMerge(Layer.mergeAll(Calendar.layer, Preferences.layer, Dialogs.layer, ...extra)),
    Layer.provideMerge(Editors.layer),
    Layer.provideMerge(Layer.mergeAll(Navigation.layer, Notices.layer)),
    Layer.provideMerge(Layer.mergeAll(Today.layer, RemoteImages.layer)),
    Layer.provideMerge(journalLayer),
  );
}

export type StorageLayer = Layer.Layer<Storage, StoreError>;

/** Builds the app's one runtime from these. */
export const mainLayer = (storage: StorageLayer, features: ReadonlyArray<Feature>) =>
  appLayer(features).pipe(Layer.provideMerge(storage));

export type MainServices = Layer.Success<ReturnType<typeof mainLayer>>;
