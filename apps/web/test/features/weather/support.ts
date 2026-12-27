import { RecordStore, StaleRecord, type StoreError } from "@ichinichi/contracts";
import { parseDay, type Day, type Weather } from "@ichinichi/core";
import { Journal, layer as journalLayer, type JournalError } from "@ichinichi/journal";
import { FakeCrypto, MemoryRecordStore } from "@ichinichi/testing";
import { Context, Deferred, Effect, Layer, PubSub, Stream, SubscriptionRef } from "effect";
import { Forecasts, NoForecast, type PlaceName } from "../../../src/features/weather/forecasts";
import { locate } from "../../../src/features/weather/locate";
import type { Coordinates, RoundedPosition, Unit } from "../../../src/features/weather/place";
import { DailyWeather } from "../../../src/features/weather/service";

export const [yesterday, today, nextDay] = ["26-12-2026", "27-12-2026", "28-12-2026"].map(
  (text) => parseDay(text) as Day,
);
const rain = { icon: "🌧️", temperatureHigh: 9, temperatureLow: 3 };

interface Options {
  /** What the app stored in earlier runs. */
  readonly settings?: Record<string, string>;
  /** Null: the user refuses. */
  readonly position?: Coordinates | null;
  readonly name?: PlaceName;
  readonly offline?: boolean;
  /** Lets every attempt to store something fail while `error` is set. */
  readonly trouble?: { error: StoreError | null };
  /** Runs before the feature starts. */
  readonly before?: (journal: Journal["Service"]) => Effect.Effect<unknown, JournalError>;
}

/** The weather feature on a real journal in memory, with a fake weather service. */
export const support = Effect.fnUntraced(function* (options: Options = {}) {
  /** While set, everyone who reads a record waits here until this many have read it. */
  let meeting: { waiting: number; readonly open: Deferred.Deferred<void> } | null = null;
  let staleWrites = 0;
  const store = Layer.effect(
    RecordStore,
    Effect.map(RecordStore, (real) =>
      RecordStore.of({
        ...real,
        get: (id) =>
          Effect.tap(real.get(id), () => {
            if (!meeting || meeting.waiting === 0) return Effect.void;
            const { open } = meeting;
            meeting.waiting--;
            return meeting.waiting === 0
              ? Effect.asVoid(Deferred.succeed(open, undefined))
              : Deferred.await(open);
          }),
        writeLocal: (...args) =>
          Effect.suspend(() =>
            options.trouble?.error
              ? Effect.fail(options.trouble.error)
              : real.writeLocal(...args),
          ).pipe(
            Effect.tapError((error) =>
              Effect.sync(() => void (error instanceof StaleRecord && staleWrites++)),
            ),
          ),
      }),
    ),
  ).pipe(Layer.provide(MemoryRecordStore.layer));

  const base = yield* Layer.build(
    journalLayer.pipe(Layer.provideMerge(Layer.mergeAll(store, FakeCrypto.layer()))),
  );
  const journal = Context.get(base, Journal);
  if (options.before) yield* options.before(journal);
  const problems: JournalError[] = [];
  yield* journal.events.pipe(
    Stream.runForEach((event) =>
      Effect.sync(() => void (event._tag === "Problem" && problems.push(event.error))),
    ),
    Effect.forkScoped({ startImmediately: true }),
  );

  const answers: { forecast: Omit<Weather, "city" | "unit"> | null } = {
    forecast: options.offline ? null : rain,
  };
  const asked: { day: Day; position: RoundedPosition; unit: Unit }[] = [];
  const named: RoundedPosition[] = [];
  const forecasts = Layer.succeed(Forecasts, {
    forecast: (day, position, unit) =>
      Effect.suspend(() => {
        asked.push({ day, position, unit });
        const { forecast } = answers;
        if (!forecast) return Effect.fail(new NoForecast());
        const { icon, temperatureHigh, temperatureLow } = forecast;
        return Effect.succeed({ icon, temperatureHigh, temperatureLow, unit });
      }),
    placeName: (position) =>
      Effect.sync(() => {
        named.push(position);
        return options.name ?? { city: "", countryCode: null };
      }),
  });

  const settings: Record<string, string> = { ...options.settings };
  const day = yield* SubscriptionRef.make(today);
  const wakes = yield* PubSub.unbounded<void>();
  let questions = 0;
  const built = yield* Layer.build(
    DailyWeather.layerOn({
      readSetting: (key) => settings[key] ?? null,
      writeSetting: (key, value) => {
        if (value === null) delete settings[key];
        else settings[key] = value;
      },
      zone: "Europe/Berlin",
      language: "en-US",
      today: day,
      wakes: Stream.fromPubSub(wakes),
      locate: Effect.suspend(() => {
        questions++;
        const { position } = options;
        return locate({
          getCurrentPosition: (found, refuse) =>
            position
              ? found({ coords: position } as GeolocationPosition)
              : refuse?.({ code: 1 } as GeolocationPositionError),
        });
      }),
    }).pipe(Layer.provide(Layer.mergeAll(Layer.succeed(Journal, journal), forecasts))),
  );
  const actor = Context.get(built, DailyWeather);

  return {
    journal,
    store: Context.get(base, RecordStore),
    problems,
    answers,
    asked,
    named,
    settings,
    day,
    wake: PubSub.publish(wakes, undefined),
    /** How often the browser was asked where the user is. */
    located: () => questions,
    weather: { send: actor.send, now: () => SubscriptionRef.getUnsafe(actor.state) },
    /** Runs effects that all read the same version of a record before any goes on. */
    meet: Effect.fnUntraced(function* <E>(effects: ReadonlyArray<Effect.Effect<unknown, E>>) {
      meeting = { waiting: effects.length, open: yield* Deferred.make<void>() };
      const before = staleWrites;
      yield* Effect.all(effects, { concurrency: "unbounded" });
      meeting = null;
      return { staleWrites: staleWrites - before };
    }),
  };
});
