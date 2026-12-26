import type { Day } from "@ichinichi/core";
import { Journal } from "@ichinichi/journal";
import { spawn, type Actor } from "@ichinichi/machine";
import { Context, Effect, Layer, Stream, SubscriptionRef, type Scope } from "effect";
import { crashed } from "../../platform/crashed";
import { Today } from "../../platform/today";
import { wakes } from "../../platform/wake";
import { Notices } from "../notices";
import { LastWords } from "./lastWords";
import {
  machine,
  unsavedOf,
  type EditorCommand,
  type EditorEvent,
  type EditorState,
} from "./machine";

type Editor = Actor<EditorState, EditorEvent>;

/** The editor of each day that was opened since the app started. */
export class Editors extends Context.Service<
  Editors,
  {
    /**
     * Always returns the same editor for a day. It lives as long as the app, so
     * leaving a day never interrupts a save.
     */
    readonly open: (day: Day) => Editor;
  }
>()("@ichinichi/web/Editors") {
  static readonly layer = Layer.effect(
    Editors,
    Effect.gen(function* () {
      const journal = yield* Journal;
      const notices = yield* Notices;
      const today = yield* Today;
      const lastWords = yield* LastWords;
      const context = yield* Effect.context<Scope.Scope>();
      const editors = new Map<Day, Editor>();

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
        // There is no other place left, so the user has to wait for the save.
        if (!keepUnsaved()) event.preventDefault();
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

      return Editors.of({
        open: (day) => {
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
        },
      });
    }),
  ).pipe(Layer.provide(LastWords.layer));
}
