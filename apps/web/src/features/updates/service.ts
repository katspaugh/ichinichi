import { spawn, type Actor } from "@ichinichi/machine";
import { Context, Effect, Layer, Schedule, Stream } from "effect";
import { wakes } from "../../platform/wake";
import { machine, type UpdatesEvent, type UpdatesState } from "./machine";

/** What this feature needs from the browser. */
export interface Browser {
  readonly serviceWorker: ServiceWorkerContainer;
  readonly reload: () => void;
}

/** The dev server has no service worker, and the desktop app has its files with it. */
const thisBrowser = (): Browser | null =>
  import.meta.env.PROD && "serviceWorker" in navigator && !("__TAURI_INTERNALS__" in window)
    ? { serviceWorker: navigator.serviceWorker, reload: () => location.reload() }
    : null;

/** Keeps a copy of the app for offline use, and tells when a new version is there. */
export class Updates extends Context.Service<Updates, Actor<UpdatesState, UpdatesEvent>>()(
  "@ichinichi/web/Updates",
) {
  static readonly layerFor = (browser: () => Browser | null) =>
    Layer.effect(
      Updates,
      Effect.gen(function* () {
        const found = browser();
        let registration: ServiceWorkerRegistration | undefined;
        const actor = yield* spawn(machine, {
          run: () =>
            Effect.gen(function* () {
              registration?.waiting?.postMessage({ type: "SKIP_WAITING" });
              // The new version takes over, and the page reloads before this ends.
              yield* Effect.sleep("10 seconds");
              return { _tag: "Failed" } as const;
            }),
          onCrash: (): UpdatesEvent => ({ _tag: "Failed" }),
        });
        if (found) {
          yield* watch(found, actor, (started) => (registration = started)).pipe(
            // Private windows refuse. The app then works as long as it is online.
            Effect.catch((error) => Effect.logWarning("No copy for offline use", error)),
            Effect.forkScoped,
          );
        }
        return Updates.of(actor);
      }),
    );
  static readonly layer = Updates.layerFor(thisBrowser);
}

const watch = Effect.fnUntraced(function* (
  { serviceWorker, reload }: Browser,
  actor: Actor<UpdatesState, UpdatesEvent>,
  onStarted: (registration: ServiceWorkerRegistration) => void,
) {
  // Without one, the page is the newest version, straight from the server.
  const isUpdate = serviceWorker.controller !== null;
  if (isUpdate) {
    yield* Stream.fromEventListener(serviceWorker, "controllerchange").pipe(
      // Also in the other tabs: files of their old version are gone now.
      Stream.runForEach(() => Effect.sync(reload)),
      Effect.forkScoped({ startImmediately: true }),
    );
  }
  // The current app's worker has the same name, so this one takes its place.
  const registration = yield* Effect.tryPromise(() => serviceWorker.register("/sw.js"));
  onStarted(registration);

  const tell = Effect.suspend(() =>
    registration.waiting && serviceWorker.controller
      ? actor.send({ _tag: "Found" })
      : Effect.void,
  );
  yield* tell;
  yield* Stream.fromEventListener(registration, "updatefound").pipe(
    Stream.switchMap(() =>
      registration.installing
        ? Stream.fromEventListener(registration.installing, "statechange")
        : Stream.empty,
    ),
    Stream.runForEach(() => tell),
    Effect.forkScoped({ startImmediately: true }),
  );
  // An open app would otherwise never look for a new version.
  yield* Stream.merge(Stream.fromSchedule(Schedule.spaced("1 hour")), wakes).pipe(
    Stream.runForEach(() => Effect.ignore(Effect.tryPromise(() => registration.update()))),
  );
});
