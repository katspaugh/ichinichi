import { BlobId } from "@ichinichi/contracts";
import { envelope, runTest } from "@ichinichi/testing";
import { Effect, SubscriptionRef } from "effect";
import { expect, it } from "vitest";
import { RemoteImages } from "../../src/platform/remoteImages";

const id = BlobId.make("image");
const sealed = envelope("sealed");

it("has no source until sync starts, and none after sync ends", () =>
  runTest(
    Effect.gen(function* () {
      const { fetch, provideWhileOpen } = yield* RemoteImages;
      expect(yield* SubscriptionRef.get(fetch)).toBeNull();
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* provideWhileOpen(() => Effect.succeed(sealed));
          const get = yield* SubscriptionRef.get(fetch);
          expect(yield* get?.(id) ?? Effect.succeed(null)).toBe(sealed);
        }),
      );
      expect(yield* SubscriptionRef.get(fetch)).toBeNull();
    }).pipe(Effect.provide(RemoteImages.layer)),
  ));

it("keeps the source of a sync that started before the last one had ended", () =>
  runTest(
    Effect.gen(function* () {
      const { fetch, provideWhileOpen } = yield* RemoteImages;
      const later = () => Effect.succeed(null);
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Effect.scoped(
            Effect.andThen(
              provideWhileOpen(() => Effect.succeed(null)),
              SubscriptionRef.set(fetch, later),
            ),
          );
          expect(yield* SubscriptionRef.get(fetch)).toBe(later);
        }),
      );
    }).pipe(Effect.provide(RemoteImages.layer)),
  ));
