import { Effect, FiberMap, Queue, SubscriptionRef, type Cause, type Scope } from "effect";

/** Work for the outside world. A command replaces a running one with the same key. */
export interface Command {
  readonly _tag: string;
  /** Defaults to a key of its own, so nothing cancels it. */
  readonly key?: string;
}

export type Step<State, Cmd extends Command> = readonly [
  state: State,
  commands?: ReadonlyArray<Cmd>,
];

/**
 * A pure description of behaviour. State is a union of tagged cases, so
 * impossible combinations cannot be written down. An event that means nothing in
 * the current state returns that state unchanged.
 */
export interface Machine<State, Event, Cmd extends Command> {
  readonly initial: Step<State, Cmd>;
  readonly transition: (state: State, event: Event) => Step<State, Cmd>;
}

export interface Actor<State, Event> {
  readonly state: SubscriptionRef.SubscriptionRef<State>;
  /** Queues an event. Events are handled one at a time, in order. */
  readonly send: (event: Event) => Effect.Effect<void>;
}

export interface Handlers<Event, Cmd, R> {
  /** Runs a command. The event it returns, if any, is sent back to the machine. */
  readonly run: (command: Cmd) => Effect.Effect<Event | void, never, R>;
  /** Turns a crash in a command into an event, so no state can wait forever. */
  readonly onCrash: (command: Cmd, cause: Cause.Cause<never>) => Event;
}

/**
 * Runs a machine until the scope closes. Changing state does not cancel running
 * commands: a save in progress finishes even if the user keeps typing.
 */
export const spawn = Effect.fnUntraced(function* <State, Event, Cmd extends Command, R>(
  machine: Machine<State, Event, Cmd>,
  { run, onCrash }: Handlers<Event, Cmd, R>,
): Effect.fn.Return<Actor<State, Event>, never, R | Scope.Scope> {
  const [first, firstCommands = []] = machine.initial;
  const state = yield* SubscriptionRef.make(first);
  const events = yield* Queue.unbounded<Event>();
  const fibers = yield* FiberMap.make<string>();
  let unique = 0;

  const start = (command: Cmd) =>
    FiberMap.run(
      fibers,
      command.key === undefined ? `#${unique++}` : `key:${command.key}`,
      run(command).pipe(
        Effect.catchCause((cause) => Effect.succeed(onCrash(command, cause))),
        Effect.flatMap((event) =>
          event === undefined ? Effect.void : Queue.offer(events, event as Event),
        ),
      ),
    );

  const handle = Effect.fnUntraced(function* (event: Event) {
    const current = yield* SubscriptionRef.get(state);
    const [next, commands = []] = machine.transition(current, event);
    if (next !== current) yield* SubscriptionRef.set(state, next);
    yield* Effect.forEach(commands, start, { discard: true });
  });

  yield* Effect.forEach(firstCommands, start, { discard: true });
  yield* Queue.take(events).pipe(Effect.flatMap(handle), Effect.forever, Effect.forkScoped);

  return { state, send: (event) => Effect.asVoid(Queue.offer(events, event)) };
});
