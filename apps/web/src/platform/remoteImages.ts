import type { BlobId, Envelope, RemoteError } from "@ichinichi/contracts";
import { Context, Effect, Layer, SubscriptionRef, type Scope } from "effect";

/** Asks the server for a sealed image. Null if the server does not have it. */
export type FetchImage = (id: BlobId) => Effect.Effect<Envelope | null, RemoteError>;

/**
 * Where to get images that another device made. The account feature provides it,
 * and whoever shows images uses it for one that is not in `BlobStore`. Open the
 * envelope first and store it only if that works.
 */
export class RemoteImages extends Context.Service<
  RemoteImages,
  {
    /** Null while sync is off. Ask again for missing images when it changes. */
    readonly fetch: SubscriptionRef.SubscriptionRef<FetchImage | null>;
    /** For sync: makes this the source until the scope closes. */
    readonly provideWhileOpen: (fetch: FetchImage) => Effect.Effect<void, never, Scope.Scope>;
  }
>()("@ichinichi/web/RemoteImages") {
  static readonly layer = Layer.effect(
    RemoteImages,
    Effect.gen(function* () {
      const fetch = yield* SubscriptionRef.make<FetchImage | null>(null);
      return RemoteImages.of({
        fetch,
        provideWhileOpen: (source) =>
          Effect.acquireRelease(SubscriptionRef.set(fetch, source), () =>
            // Another sync may have started in the meantime.
            SubscriptionRef.update(fetch, (current) => (current === source ? null : current)),
          ),
      });
    }),
  );
}
