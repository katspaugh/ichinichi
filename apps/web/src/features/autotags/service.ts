import { dayParts, sectionTypes, Day, type Note } from "@ichinichi/core";
import { Journal } from "@ichinichi/journal";
import { spawn, type Actor } from "@ichinichi/machine";
import { Context, Effect, Layer, Queue, Schema, Stream, SubscriptionRef } from "effect";
import { sealedSetting } from "../../platform/sealed";
import { readSetting, writeSetting } from "../../platform/storage";
import { wakes } from "../../platform/wake";
import { explain } from "../../ui/problems";
import { Navigation, type NavigationState } from "../navigation";
import { entryText } from "./activities";
import { makeClassifier } from "./classifier";
import {
  machine,
  type AutoTagsCommand,
  type AutoTagsEvent,
  type AutoTagsState,
  type Entry,
} from "./machine";

/** Says only whether the user has agreed. The current app uses the same name. */
const CONSENT = "ichinichi_auto_tags_model_v1";
const hasConsent = () => readSetting(CONSENT) === "enabled";

/** How long to wait after an edit, in milliseconds. */
const PAUSE = 3_000;

const Names = Schema.Array(Schema.String);
const Results = Schema.Array(
  Schema.Struct({ day: Day, hash: Schema.String, custom: Names, tags: Names }),
);
/** One for each year. What it holds came from notes, so it is encrypted. */
const stored = (year: number) => sealedSetting(`auto-tags:${year}`, Results);

const createWorker = () =>
  new Worker(new URL("./activityWorker.ts", import.meta.url), { type: "module" });

const yearOf = (state: NavigationState) =>
  state._tag === "Year" ? state.year : dayParts(state.day).year;

const paused = (error: Parameters<typeof explain>[0]) =>
  Effect.succeed<AutoTagsEvent>({ _tag: "Paused", message: explain(error) });

const prepare = Effect.fnUntraced(function* ({ day, blocks }: Note) {
  const text = entryText(blocks);
  const bytes = yield* Effect.promise(() =>
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
  );
  const hash = Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0"));
  return { day, text, hash: hash.join(""), types: sectionTypes(blocks) } satisfies Entry;
});

/** Finds activities in notes, with a model on this device. Off until the user agrees. */
export class AutoTags extends Context.Service<AutoTags, Actor<AutoTagsState, AutoTagsEvent>>()(
  "@ichinichi/web/AutoTags",
) {
  static readonly layer = Layer.effect(
    AutoTags,
    Effect.gen(function* () {
      const journal = yield* Journal;
      const navigation = yield* Navigation;
      const context = yield* Effect.context<Effect.Services<ReturnType<typeof stored>>>();
      const progress = yield* Queue.unbounded<string>();
      const model = yield* makeClassifier(createWorker, (message) =>
        Queue.offerUnsafe(progress, message),
      );

      const run = (command: AutoTagsCommand): Effect.Effect<AutoTagsEvent | void> => {
        switch (command._tag) {
          case "Remember":
            return Effect.sync(() => writeSetting(CONSENT, command.isOn ? "enabled" : null));
          case "Load": {
            const { year } = command;
            return Effect.gen(function* () {
              const notes = yield* journal.notes;
              const entries = yield* Effect.forEach(
                notes.filter(({ day }) => dayParts(day).year === year),
                prepare,
              );
              const setting = yield* Effect.provideContext(stored(year), context);
              // Those that cannot be read are lost, but the model can find them again.
              const read = Effect.catch(setting.read, () => Effect.succeed(null));
              const results = (yield* read) ?? [];
              return { _tag: "Loaded", year, entries, results } satisfies AutoTagsEvent;
            }).pipe(
              Effect.catch(paused),
            );
          }
          case "Look": {
            const { day } = command;
            return Effect.sleep(PAUSE).pipe(
              Effect.andThen(journal.read(day)),
              Effect.flatMap((note) => (note ? prepare(note) : Effect.succeed(null))),
              Effect.map((entry): AutoTagsEvent => ({ _tag: "Looked", day, entry })),
              Effect.catch(paused),
            );
          }
          case "Classify": {
            const { entry, custom } = command;
            const { day, hash } = entry;
            return model.classify({ text: entry.text, custom }).pipe(
              Effect.map(
                (tags): AutoTagsEvent => ({ _tag: "Tagged", result: { day, hash, custom, tags } }),
              ),
              Effect.catch(({ message }) =>
                Effect.succeed<AutoTagsEvent>({ _tag: "ModelFailed", message }),
              ),
            );
          }
          case "Stop":
            return model.stop;
          case "Save":
            return Effect.provideContext(stored(command.year), context).pipe(
              Effect.flatMap((setting) => setting.write(command.results)),
              Effect.catch(paused),
            );
        }
      };

      const year = yearOf(yield* SubscriptionRef.get(navigation.state));
      const actor = yield* spawn(machine(year, hasConsent()), {
        run,
        onCrash: ({ _tag }): AutoTagsEvent => ({
          _tag: _tag === "Classify" ? "ModelFailed" : "Paused",
          message: explain({ _tag: "Crashed" }),
        }),
      });

      const follow = <A>(stream: Stream.Stream<A>, eventOf: (value: A) => AutoTagsEvent | null) =>
        stream.pipe(
          Stream.runForEach((value) => {
            const event = eventOf(value);
            return event ? actor.send(event) : Effect.void;
          }),
          Effect.forkScoped({ startImmediately: true }),
        );
      yield* follow(Stream.fromQueue(progress), (message) => ({ _tag: "Progress", message }));
      yield* follow(journal.events, (event) => (event._tag === "Changed" ? event : null));
      yield* follow(wakes, () => ({ _tag: "Woke" }));
      yield* follow(SubscriptionRef.changes(navigation.state), (state) => ({
        _tag: "YearSeen",
        year: yearOf(state),
      }));
      yield* follow(Stream.fromEventListener<StorageEvent>(window, "storage"), ({ key }) =>
        key === CONSENT ? { _tag: hasConsent() ? "Enabled" : "Disabled" } : null,
      );
      return AutoTags.of(actor);
    }),
  );
}
