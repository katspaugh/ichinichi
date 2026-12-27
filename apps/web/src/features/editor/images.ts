import { BlobId, BlobStore, JournalCrypto, type StoreError } from "@ichinichi/contracts";
import { Context, Effect, Layer, Stream, SubscriptionRef } from "effect";
import { readPicture, showable, type UnreadableImage } from "../../platform/pictures";
import { RemoteImages, type FetchImage } from "../../platform/remoteImages";
import { wakes } from "../../platform/wake";

/** What to show in the place of an image. */
export type Shown =
  /** `notKept`: why it could not be stored on this device when it was fetched. */
  | { readonly _tag: "Picture"; readonly blob: Blob; readonly notKept: StoreError | null }
  /** Not on this device, and at the moment there is no way to get it. */
  | { readonly _tag: "Missing" }
  | { readonly _tag: "Failed" };

interface Found {
  readonly shown: Shown;
  /** Stores what was fetched, if that has failed. */
  readonly keep: Effect.Effect<void, StoreError> | null;
}

/** Tries again whenever the app wakes, until it works. Emits nothing. */
const keepLater = (keep: Effect.Effect<void, StoreError>) =>
  wakes.pipe(
    Stream.mapEffect(() => Effect.isSuccess(keep)),
    Stream.takeUntil((isKept) => isKept),
    Stream.drain,
  );

/** The images in notes. They are sealed, and lie beside the notes. */
export class Images extends Context.Service<
  Images,
  {
    /** Stores a file. Returns the block that shows it in a note. */
    readonly add: (file: File) => Effect.Effect<string, UnreadableImage | StoreError>;
    /**
     * An image, fetched if necessary. While it is missing, it is looked for again. Once
     * it is shown it stays, and only storing it is tried again.
     */
    readonly watch: (id: BlobId, type: string) => Stream.Stream<Shown>;
  }
>()("@ichinichi/web/Images") {
  static readonly layer = Layer.effect(
    Images,
    Effect.gen(function* () {
      const blobs = yield* BlobStore;
      const crypto = yield* JournalCrypto;
      const remote = yield* RemoteImages;

      const add = Effect.fnUntraced(function* (file: File) {
        const { bytes, type, width, height } = yield* readPicture(file);
        const id = BlobId.make(yield* crypto.randomId);
        yield* blobs.put(id, yield* crypto.sealBlob(id, bytes), false);
        const image = document.createElement("img");
        image.setAttribute("data-image-id", id);
        image.setAttribute("data-image-type", type);
        image.setAttribute("alt", file.name);
        image.setAttribute("width", String(width));
        image.setAttribute("height", String(height));
        const line = document.createElement("div");
        line.append(image);
        return line.outerHTML;
      });

      const missing: Found = { shown: { _tag: "Missing" }, keep: null };
      const failed: Found = { shown: { _tag: "Failed" }, keep: null };
      const find = (id: BlobId, type: string, fetch: FetchImage | null) =>
        Effect.gen(function* () {
          const known = yield* blobs.get(id);
          const envelope =
            known ?? (yield* Effect.orElseSucceed(fetch?.(id) ?? Effect.succeed(null), () => null));
          if (!envelope) return missing;
          const bytes = yield* crypto.openBlob(id, envelope);
          const keep = blobs.put(id, envelope, true);
          // Without space for it, the image can still be shown this once.
          const notKept = known
            ? null
            : yield* keep.pipe(
                Effect.as(null),
                Effect.catch((error) => Effect.succeed(error)),
              );
          const blob = yield* showable(bytes, type);
          return { shown: { _tag: "Picture", blob, notKept }, keep: notKept && keep } satisfies Found;
        }).pipe(Effect.orElseSucceed(() => failed));

      return Images.of({
        add,
        watch: (id, type) =>
          SubscriptionRef.changes(remote.fetch).pipe(
            Stream.switchMap((fetch) =>
              Stream.concat(Stream.make(undefined), wakes).pipe(
                Stream.mapEffect(() => find(id, type, fetch)),
              ),
            ),
            Stream.takeUntil(({ shown }) => shown._tag === "Picture"),
            Stream.changesWith((a, b) => a.shown._tag === b.shown._tag),
            Stream.flatMap(({ shown, keep }) =>
              keep ? Stream.concat(Stream.make(shown), keepLater(keep)) : Stream.make(shown),
            ),
          ),
      });
    }),
  );
}
