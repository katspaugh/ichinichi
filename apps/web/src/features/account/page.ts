import { Context, Effect, Layer, Option, Queue, Stream } from "effect";
import { Editors } from "../editor";
import { parseLink, type EmailLink } from "./link";

/** The browser tab, as far as the account needs it. */
export class Page extends Context.Service<
  Page,
  {
    /** The link that opened the page, if it came from an email. */
    readonly link: EmailLink | null;
    /** Waits until all text is stored. False if that fails or takes too long. */
    readonly settled: Effect.Effect<boolean>;
    /**
     * Starts the app anew, so that everything in it belongs to the journal to show. Waits
     * for `settled` first. What cannot be stored is kept, and stored at the next start.
     */
    readonly reload: Effect.Effect<void>;
    /** The tab is looked at again, or is online again. */
    readonly wakes: Stream.Stream<void>;
    /** The tab is no longer seen, and may be closed without another word. */
    readonly hides: Stream.Stream<void>;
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

const hides = Stream.suspend(() =>
  Stream.fromEventListener(document, "visibilitychange").pipe(
    Stream.filter(() => document.visibilityState === "hidden"),
    Stream.map(() => undefined),
  ),
);

/** Storage that does not answer must not keep the user waiting for ever. */
const PATIENCE = "3 seconds";

export const layer = (link: EmailLink | null) =>
  Layer.effect(
    Page,
    Effect.gen(function* () {
      const { storeAll } = yield* Editors;
      const isStored = Effect.map(storeAll, (unstored) => unstored.length === 0);
      const settled = isStored.pipe(
        Effect.timeoutOption(PATIENCE),
        Effect.map(Option.getOrElse(() => false)),
      );
      const restart = Effect.sync(() => location.reload());
      const reload = Effect.gen(function* () {
        const isSettled = yield* settled;
        yield* restart;
        // The browser asks before it drops an image that is still being stored, and the
        // user may stay. Then this goes on, and nothing is lost by leaving later.
        if (!isSettled && (yield* isStored)) yield* restart;
      });
      // A link opened in this tab differs only behind `#`, for which no browser loads the
      // page. The next start takes it.
      yield* Stream.fromEventListener(window, "hashchange").pipe(
        Stream.filter(() => parseLink(location.hash) !== null),
        Stream.runForEach(() => reload),
        Effect.forkScoped({ startImmediately: true }),
      );
      return Page.of({ link, settled, reload, wakes, hides });
    }),
  );
