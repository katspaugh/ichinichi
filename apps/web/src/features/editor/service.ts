import type { Day } from "@ichinichi/core";
import { Journal } from "@ichinichi/journal";
import { spawn, type Actor } from "@ichinichi/machine";
import { Context, Effect, Layer, Stream, SubscriptionRef, type Scope } from "effect";
import { crashed } from "../../platform/crashed";
import { Today } from "../../platform/today";
import { wakes } from "../../platform/wake";
import { Notices } from "../notices";
import {
  isUnsaved,
  machine,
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

      // Storing takes a few milliseconds, and nothing can finish once the page is
      // being closed. So the browser asks first if the last words are not stored yet.
      if (typeof window !== "undefined") {
        const guard = (event: BeforeUnloadEvent) => {
          const states = [...editors.values()].map(({ state }) => SubscriptionRef.getUnsafe(state));
          if (states.some(isUnsaved)) event.preventDefault();
        };
        yield* Effect.acquireRelease(
          Effect.sync(() => window.addEventListener("beforeunload", guard)),
          () => Effect.sync(() => window.removeEventListener("beforeunload", guard)),
        );
      }

      return Editors.of({
        open: (day) => {
          const known = editors.get(day);
          if (known) return known;
          const editor = Effect.runSyncWith(context)(start(day));
          editors.set(day, editor);
          return editor;
        },
      });
    }),
  );
}
