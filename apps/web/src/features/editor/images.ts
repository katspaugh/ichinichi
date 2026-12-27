import { BlobId, BlobStore, JournalCrypto, type StoreError } from "@ichinichi/contracts";
import { Context, Effect, Layer, Stream, SubscriptionRef } from "effect";
import { readPicture, safeType, type UnreadableImage } from "../../platform/pictures";
import { RemoteImages, type FetchImage } from "../../platform/remoteImages";
import { wakes } from "../../platform/wake";

/** What to show in the place of an image. */
export type Shown =
  | { readonly _tag: "Picture"; readonly blob: Blob }
  /** Not on this device, and at the moment there is no way to get it. */
  | { readonly _tag: "Missing" }
  | { readonly _tag: "Failed" };

/** The images in notes. They are sealed, and lie beside the notes. */
export class Images extends Context.Service<
  Images,
  {
    /** Stores a file. Returns the block that shows it in a note. */
    readonly add: (file: File) => Effect.Effect<string, UnreadableImage | StoreError>;
    /** An image, fetched if necessary. While it is missing, it is looked for again. */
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

      const find = (id: BlobId, type: string, fetch: FetchImage | null) =>
        Effect.gen(function* () {
          const known = yield* blobs.get(id);
          const envelope =
            known ?? (yield* Effect.orElseSucceed(fetch?.(id) ?? Effect.succeed(null), () => null));
          if (!envelope) return { _tag: "Missing" } as const;
          const bytes = yield* crypto.openBlob(id, envelope);
          // Without space for it, the image can still be shown this once.
          if (!known) yield* Effect.ignore(blobs.put(id, envelope, true));
          const blob = new Blob([Uint8Array.from(bytes)], { type: safeType(type) });
          return { _tag: "Picture", blob } as const;
        }).pipe(Effect.orElseSucceed((): Shown => ({ _tag: "Failed" })));

      return Images.of({
        add,
        watch: (id, type) =>
          SubscriptionRef.changes(remote.fetch).pipe(
            Stream.switchMap((fetch) =>
              Stream.concat(Stream.make(undefined), wakes).pipe(
                Stream.mapEffect(() => find(id, type, fetch)),
              ),
            ),
            Stream.takeUntil(({ _tag }) => _tag === "Picture"),
            Stream.changesWith((a, b) => a._tag === b._tag),
          ),
      });
    }),
  );
}
