import type { Day, Weather } from "@ichinichi/core";
import { Journal } from "@ichinichi/journal";
import { spawn, type Actor } from "@ichinichi/machine";
import { Context, Effect, Layer, Stream, SubscriptionRef } from "effect";
import { Forecasts } from "./forecasts";
import type { NotShared } from "./locate";
import {
  machine,
  startFrom,
  type WeatherCommand,
  type WeatherEvent,
  type WeatherState,
} from "./machine";
import { unitFor, type RoundedPosition } from "./place";
import { storedPlace } from "./settings";

/** What the feature needs from the device it runs on. */
export interface Surroundings {
  readonly readSetting: (key: string) => string | null;
  readonly writeSetting: (key: string, value: string | null) => void;
  /** As in "Europe/Berlin". */
  readonly zone: string;
  readonly language: string;
  readonly today: SubscriptionRef.SubscriptionRef<Day>;
  /** Emits when it is worth trying again: the page is seen, or the network is back. */
  readonly wakes: Stream.Stream<void>;
  readonly locate: Effect.Effect<RoundedPosition, NotShared>;
}

/** Today's weather, which it also saves with today's note. */
export class DailyWeather extends Context.Service<
  DailyWeather,
  Actor<WeatherState, WeatherEvent>
>()("@ichinichi/web/DailyWeather") {
  static readonly layerOn = (surroundings: Surroundings) =>
    Layer.effect(
      DailyWeather,
      Effect.gen(function* () {
        const journal = yield* Journal;
        const forecasts = yield* Forecasts;
        const { readSetting, writeSetting, zone, language, today, wakes } = surroundings;

        const ask = Effect.fnUntraced(function* ({
          day,
          position,
          city,
          isGuess,
          unit,
        }: Extract<WeatherCommand, { _tag: "Ask" }>) {
          // A guessed city is known by name, so nobody needs to be asked about it.
          const place = isGuess
            ? { city, countryCode: null }
            : yield* forecasts.placeName(position);
          const { countryCode } = place;
          const forecast = yield* forecasts.forecast(
            day,
            position,
            unitFor(unit, { zone, language, countryCode }),
          );
          return { ...forecast, city: place.city || city } satisfies Weather;
        });

        /** Returns whether the note has weather now. A day without a note does not get one. */
        const save = Effect.fnUntraced(function* ({
          day,
          weather,
          replaces,
        }: Extract<WeatherCommand, { _tag: "Save" }>) {
          const note = yield* journal.read(day);
          if (!note) return false;
          if (replaces || !note.weather) yield* journal.write(day, { weather }, note);
          return true;
        });

        const run = (command: WeatherCommand): Effect.Effect<WeatherEvent | void> => {
          switch (command._tag) {
            case "Store":
              return Effect.sync(() => writeSetting(command.key, command.value));
            case "Ask": {
              const { request } = command;
              return ask(command).pipe(
                Effect.map((weather): WeatherEvent => ({ _tag: "Answered", request, weather })),
                Effect.catch(() => Effect.succeed<WeatherEvent>({ _tag: "AskFailed", request })),
              );
            }
            case "Save": {
              const { request } = command;
              return save(command).pipe(
                Effect.map((isSaved): WeatherEvent | void =>
                  isSaved ? { _tag: "Saved", request } : undefined,
                ),
                // Whoever writes or opens the note says what is wrong. Weather can wait.
                Effect.catch(() => Effect.succeed<WeatherEvent>({ _tag: "SaveFailed", request })),
              );
            }
            case "AskLater":
              return Effect.as(Effect.sleep(command.seconds * 1000), { _tag: "AskDue" });
            case "SaveLater":
              return Effect.as(Effect.sleep(command.seconds * 1000), { _tag: "SaveDue" });
            case "StopAsking":
              return Effect.void;
            case "Locate":
              return surroundings.locate.pipe(
                Effect.map((position): WeatherEvent => ({ _tag: "Located", position })),
                Effect.catch(() => Effect.succeed<WeatherEvent>({ _tag: "PlaceRefused" })),
              );
          }
        };

        const start = startFrom(readSetting, {
          zone,
          language,
          today: yield* SubscriptionRef.get(today),
        });
        // The old app stored the exact position.
        if (start.shared) {
          for (const { key, value } of storedPlace(start.shared)) writeSetting(key, value);
        }
        const actor = yield* spawn(machine(start), {
          run,
          onCrash: (command): WeatherEvent => {
            switch (command._tag) {
              case "Ask":
                return { _tag: "AskFailed", request: command.request };
              case "Save":
                return { _tag: "SaveFailed", request: command.request };
              default:
                return { _tag: "PlaceRefused" };
            }
          },
        });

        const follow = <A>(stream: Stream.Stream<A>, event: (value: A) => WeatherEvent | null) =>
          stream.pipe(
            Stream.runForEach((value) => {
              const next = event(value);
              return next ? actor.send(next) : Effect.void;
            }),
            Effect.forkScoped({ startImmediately: true }),
          );
        yield* follow(journal.events, (event) =>
          event._tag === "Changed" ? { _tag: "NoteChanged", day: event.day } : null,
        );
        yield* follow(SubscriptionRef.changes(today), (day) => ({ _tag: "DayPassed", today: day }));
        yield* follow(wakes, () => ({ _tag: "Woke" }));
        return DailyWeather.of(actor);
      }),
    );
}
