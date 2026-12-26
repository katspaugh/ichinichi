import { Context, Effect, Layer, Queue, Stream } from "effect";
import type { EmailLink } from "./link";

/** The browser tab, as far as the account needs it. */
export class Page extends Context.Service<
  Page,
  {
    /** The link that opened the page, if it came from an email. */
    readonly link: EmailLink | null;
    /** Waits until all text is stored. False if that fails. */
    readonly settled: Effect.Effect<boolean>;
    /** Starts the app anew, so that everything in it belongs to the journal to show. */
    readonly reload: Effect.Effect<void>;
    /** The tab is looked at again, or is online again. */
    readonly wakes: Stream.Stream<void>;
  }
>()("@ichinichi/web/Page") {}

const wakes = Stream.callback<void>((queue) =>
  Effect.gen(function* () {
    const wake = () => {
      if (document.visibilityState === "visible") Queue.offerUnsafe(queue, undefined);
    };
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        document.addEventListener("visibilitychange", wake);
        window.addEventListener("online", wake);
      }),
      () =>
        Effect.sync(() => {
          document.removeEventListener("visibilitychange", wake);
          window.removeEventListener("online", wake);
        }),
    );
  }),
);

export const layer = (link: EmailLink | null) =>
  Layer.succeed(Page, Page.of({
      link,
      // TODO: wait for the editors, once the shell offers a way.
      settled: Effect.succeed(true),
      reload: Effect.sync(() => location.reload()),
      wakes,
    }),
  );
