import { sectionTypes, type Note } from "@ichinichi/core";
import { Journal } from "@ichinichi/journal";
import { spawn, type Actor } from "@ichinichi/machine";
import { Context, Effect, Layer, Stream, SubscriptionRef } from "effect";
import { crashed } from "../../platform/crashed";
import { wakes } from "../../platform/wake";
import { AutoTags, tagsOf } from "../autotags";
import { Navigation } from "../navigation";
import { textOf, type SearchNote } from "./find";
import { machine, type SearchCommand, type SearchEvent, type SearchState } from "./machine";

/** How long notes are prepared, in milliseconds, before the page may draw again. */
const SLICE = 12;

const prepare = ({ day, blocks }: Note): SearchNote => ({
  day,
  text: textOf(blocks),
  types: sectionTypes(blocks),
});

const prepareAll = Effect.fnUntraced(function* (notes: ReadonlyArray<Note>) {
  const prepared: SearchNote[] = [];
  let began = performance.now();
  for (const note of notes) {
    prepared.push(prepare(note));
    if (performance.now() - began < SLICE) continue;
    yield* Effect.sleep(0);
    began = performance.now();
  }
  return prepared;
});

/** Finds notes by text and tag. Nothing it knows is stored or leaves the device. */
export class Search extends Context.Service<Search, Actor<SearchState, SearchEvent>>()(
  "@ichinichi/web/Search",
) {
  static readonly layer = Layer.effect(
    Search,
    Effect.gen(function* () {
      const journal = yield* Journal;
      const navigation = yield* Navigation;
      const tags = yield* AutoTags;

      const run = (command: SearchCommand): Effect.Effect<SearchEvent | void> => {
        switch (command._tag) {
          case "Read":
            return journal.notes.pipe(
              Effect.flatMap(prepareAll),
              Effect.map((notes): SearchEvent => ({ _tag: "Listed", notes })),
              Effect.catch((error) => Effect.succeed<SearchEvent>({ _tag: "ListFailed", error })),
            );
          case "Look": {
            const { day } = command;
            return journal.read(day).pipe(
              Effect.map(
                (note): SearchEvent => ({ _tag: "Looked", day, note: note && prepare(note) }),
              ),
              // It is still found by its last text until it can be read.
              Effect.catch((error) =>
                Effect.succeed<SearchEvent>({ _tag: "LookFailed", day, error }),
              ),
            );
          }
          case "Go":
            return navigation.send({ _tag: "DayOpened", day: command.day });
        }
      };

      const actor = yield* spawn(machine, {
        run,
        onCrash: (command, cause): SearchEvent =>
          command._tag === "Look"
            ? { _tag: "LookFailed", day: command.day, error: crashed(cause) }
            : { _tag: "ListFailed", error: crashed(cause) },
      });
      yield* journal.events.pipe(
        Stream.runForEach((event) => {
          if (event._tag === "Changed") return actor.send(event);
          return event._tag === "Problem" ? actor.send({ _tag: "Missed" }) : Effect.void;
        }),
        Effect.forkScoped({ startImmediately: true }),
      );
      yield* wakes.pipe(
        Stream.runForEach(() => actor.send({ _tag: "Woke" })),
        Effect.forkScoped({ startImmediately: true }),
      );
      yield* SubscriptionRef.changes(tags.state).pipe(
        Stream.map(tagsOf),
        // The state changes with every word from the model, the tags do not.
        Stream.changesWith((a, b) => JSON.stringify([...a]) === JSON.stringify([...b])),
        Stream.runForEach((found) => actor.send({ _tag: "Tagged", tags: found })),
        Effect.forkScoped({ startImmediately: true }),
      );
      return Search.of(actor);
    }),
  ).pipe(Layer.provide(AutoTags.layer));
}
