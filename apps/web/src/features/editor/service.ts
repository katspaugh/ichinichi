import type { Day } from "@ichinichi/core";
import { Journal } from "@ichinichi/journal";
import { spawn, type Actor } from "@ichinichi/machine";
import { Cause, Context, Effect, Exit, FiberSet, Layer, Option, Stream, SubscriptionRef, Scope } from "effect";
import { crashed } from "../../platform/crashed";
import { Today } from "../../platform/today";
import { wakes } from "../../platform/wake";
import { Notices } from "../notices";
import { Images } from "./images";
import { LastWords } from "./lastWords";
import {
  isUnsaved,
  machine,
  modeOf,
  unsavedOf,
  type EditorCommand,
  type EditorEvent,
  type EditorState,
  type Place,
  type Region,
} from "./machine";
import type { WatchImage } from "./pictures";

type Editor = Actor<EditorState, EditorEvent>;

/** How long closing the app waits for storage that does not answer, in milliseconds. */
const PATIENCE = 5_000;

/** The editor of each day that was opened since the app started. */
export class Editors extends Context.Service<
  Editors,
  {
    /**
     * Always returns the same editor for a day. It lives as long as the app, so
     * leaving a day never interrupts a save.
     */
    readonly open: (day: Day) => Editor;
    /**
     * Stores everything that was written, and waits for it. Returns the days whose
     * text could not be stored. It has no time limit: if storage never answers, nor
     * does this, so set one that suits. Closing the app's runtime waits 5 seconds.
     */
    readonly storeAll: Effect.Effect<ReadonlyArray<Day>>;
    /**
     * Stores image files, then puts them into the note, even if the day has left the
     * screen by then. Tells the user about those that cannot be added.
     */
    readonly addImages: (
      day: Day,
      region: Region,
      place: Place | null,
      files: ReadonlyArray<File>,
    ) => void;
    readonly watchImage: WatchImage;
  }
>()("@ichinichi/web/Editors") {
  static readonly layer = Layer.effect(
    Editors,
    Effect.gen(function* () {
      const journal = yield* Journal;
      const notices = yield* Notices;
      const today = yield* Today;
      const lastWords = yield* LastWords;
      const images = yield* Images;
      // The editors must outlive the listeners below, so that saves can finish.
      const scope = yield* Scope.make();
      const context = Context.make(Scope.Scope, scope);
      const editors = new Map<Day, Editor>();
      const adding = yield* Scope.provide(FiberSet.make(), scope);
      const add = yield* FiberSet.runtime(adding)();

      const run = (day: Day) => (command: EditorCommand): Effect.Effect<EditorEvent | void> => {
        switch (command._tag) {
          case "Read":
            return journal.read(day).pipe(
              Effect.map((note): EditorEvent => ({ _tag: "Read", note, epoch: command.epoch })),
              Effect.catch((error) => Effect.succeed<EditorEvent>({ _tag: "ReadFailed", error })),
            );
          case "Save":
            return journal.write(day, { blocks: command.blocks }, command.base).pipe(
              Effect.map((note): EditorEvent => ({ _tag: "Saved", note })),
              Effect.catch((error) => Effect.succeed<EditorEvent>({ _tag: "SaveFailed", error })),
            );
          case "RetryLater":
            return Effect.as(Effect.sleep(command.seconds * 1000), { _tag: "RetryDue" });
          case "FinishLater":
            return Effect.as(Effect.sleep(command.seconds * 1000), { _tag: "EntryFinished" });
          case "Answer":
            return Effect.sync(command.answer);
          case "TellKeptBoth":
            return notices.send({ _tag: "KeptBoth", day });
          case "TellSave":
            return notices.send(
              command.error
                ? { _tag: "SaveFailed", day, error: command.error }
                : { _tag: "Saved", day },
            );
        }
      };

      const start = (day: Day) =>
        Effect.flatMap(SubscriptionRef.get(today.day), (now) =>
          spawn(machine(day, now), {
            run: run(day),
            onCrash: (command, cause): EditorEvent =>
              command._tag === "Read"
                ? { _tag: "ReadFailed", error: crashed(cause) }
                : { _tag: "SaveFailed", error: crashed(cause) },
          }),
        );

      yield* journal.events.pipe(
        Stream.runForEach((event) => {
          const editor = event._tag === "Changed" ? editors.get(event.day) : undefined;
          return editor ? editor.send({ _tag: "Changed" }) : Effect.void;
        }),
        Effect.forkScoped({ startImmediately: true }),
      );
      const tellAll = (event: EditorEvent) =>
        Effect.forEach([...editors.values()], (editor) => editor.send(event), { discard: true });
      yield* wakes.pipe(
        Stream.runForEach(() => tellAll({ _tag: "Changed" })),
        Effect.forkScoped({ startImmediately: true }),
      );
      yield* Today.changes.pipe(
        Stream.runForEach((now) => tellAll({ _tag: "DayPassed", today: now })),
        Effect.forkScoped({ startImmediately: true }),
      );

      /** Does this page keep last words? Then they must follow what happens next. */
      let isKeeping = false;
      const keepUnsaved = () => {
        const unsaved = [...editors.values()].flatMap(({ state }) =>
          unsavedOf(SubscriptionRef.getUnsafe(state)),
        );
        if (unsaved.length === 0 && !isKeeping) return true;
        isKeeping = unsaved.length > 0;
        return lastWords.keep(unsaved);
      };
      const whenHidden = () => {
        if (document.visibilityState === "hidden") keepUnsaved();
      };
      const whenClosing = (event: BeforeUnloadEvent) => {
        // There is no other place left, so the user has to wait for the save. An image
        // has no other place either until it is stored.
        const isAdding = Effect.runSync(FiberSet.size(adding)) > 0;
        if (!keepUnsaved() || isAdding) event.preventDefault();
      };
      if (typeof window !== "undefined") {
        const listeners = new AbortController();
        const { signal } = listeners;
        // Phones end a hidden page without another word.
        document.addEventListener("visibilitychange", whenHidden, { signal });
        window.addEventListener("beforeunload", whenClosing, { signal });
        window.addEventListener("pagehide", keepUnsaved, { signal });
        yield* Effect.addFinalizer(() => Effect.sync(() => listeners.abort()));
      }

      const store = Effect.fnUntraced(function* (editor: Editor) {
        yield* Effect.callback<void>((resume) => {
          const answer = () => resume(Effect.void);
          Effect.runSync(editor.send({ _tag: "StoreNow", answer }));
        });
        const isOver = (state: EditorState) => !isUnsaved(state) || state.save._tag === "Failed";
        yield* SubscriptionRef.changes(editor.state).pipe(Stream.filter(isOver), Stream.runHead);
        return isUnsaved(yield* SubscriptionRef.get(editor.state));
      });
      const storeTexts = Effect.suspend(() =>
        Effect.forEach(
          [...editors],
          ([day, editor]) => Effect.map(store(editor), (isLeft) => (isLeft ? [day] : [])),
          { concurrency: "unbounded" },
        ),
      ).pipe(Effect.map((days) => days.flat()));
      const storeAll = Effect.gen(function* () {
        const isAdding = (yield* FiberSet.size(adding)) > 0;
        const left = yield* storeTexts;
        if (!isAdding) return left;
        // Text does not wait for images, but then they become part of it.
        yield* FiberSet.awaitEmpty(adding);
        return yield* storeTexts;
      });
      yield* Effect.addFinalizer(() =>
        storeAll.pipe(
          Effect.timeoutOption(PATIENCE),
          Effect.ensuring(Effect.sync(keepUnsaved)),
          Effect.ensuring(Scope.close(scope, Exit.void)),
          Effect.ignoreCause,
        ),
      );

      const open = (day: Day) => {
        const known = editors.get(day);
        if (known) return known;
        const editor = Effect.runSyncWith(context)(start(day));
        editors.set(day, editor);
        Effect.runSyncWith(context)(
          SubscriptionRef.changes(editor.state).pipe(
            Stream.runForEach(() => Effect.sync(() => void (isKeeping && keepUnsaved()))),
            Effect.forkScoped,
          ),
        );
        return editor;
      };

      const addImage = (file: File) =>
        images.add(file).pipe(
          Effect.map((block) => [block]),
          Effect.catchCause((cause) => {
            const error = Option.getOrElse(Cause.findErrorOption(cause), () => crashed(cause));
            return Effect.as(notices.send({ _tag: "ImageNotAdded", name: file.name, error }), []);
          }),
        );

      return Editors.of({
        storeAll,
        open,
        addImages: (day, region, place, files) => {
          const editor = open(day);
          // The entry may be finished before the images are stored.
          const state = SubscriptionRef.getUnsafe(editor.state);
          const refusal =
            state._tag !== "Open" ? "DayNotOpen" : modeOf(state) === "closed" ? "DayClosed" : null;
          const id = state._tag === "Open" ? state.composer : null;
          const target: Region =
            region._tag === "Composer" && id !== null ? { _tag: "Entry", id } : region;
          add(
            Effect.gen(function* () {
              if (refusal) {
                for (const { name } of files) {
                  yield* notices.send({ _tag: "ImageNotAdded", name, error: { _tag: refusal } });
                }
                return;
              }
              const added = (yield* Effect.forEach(files, addImage)).flat();
              if (added.length === 0) return;
              yield* editor.send({ _tag: "ImagesAdded", region: target, place, images: added });
            }),
          );
        },
        watchImage: (id, type, show) => {
          const fiber = Effect.runForkWith(context)(
            Stream.runForEach(images.watch(id, type), (shown) =>
              Effect.gen(function* () {
                show(shown);
                if (shown._tag !== "Picture" || !shown.notKept) return;
                yield* notices.send({ _tag: "Problem", error: shown.notKept });
              }),
            ),
          );
          return () => fiber.interruptUnsafe();
        },
      });
    }),
  ).pipe(Layer.provide(Layer.mergeAll(LastWords.layer, Images.layer)));
}
