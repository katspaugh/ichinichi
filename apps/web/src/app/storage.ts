import { Layer } from "effect";
import { activeJournalLayer, DeviceJournals } from "../features/account/journals";
import { layer as registryLayer } from "../features/account/registry";

/**
 * The journals of this device, and the open one with its notes, images and keys. The
 * account feature decides which one is open. Opening another needs a reload.
 */
export const storage = activeJournalLayer.pipe(
  Layer.provideMerge(Layer.mergeAll(DeviceJournals.layer, registryLayer)),
);
