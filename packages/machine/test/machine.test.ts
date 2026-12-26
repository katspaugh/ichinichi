import { Deferred, Effect, Stream, SubscriptionRef, type Scope } from "effect";
import { describe, expect, it } from "vitest";
import { spawn, type Command, type Machine } from "../src/index";

/** A small save flow, the case that a naive design gets wrong. */
type State =
  | { _tag: "Clean" }
  | { _tag: "Saving"; text: string; next: string | null }
  | { _tag: "Failed"; text: string };
type Event = { _tag: "Typed"; text: string } | { _tag: "Saved" } | { _tag: "SaveFailed" };
interface Save extends Command {
  _tag: "Save";
  text: string;
}

const save = (text: string): Save => ({ _tag: "Save", text });
const saver: Machine<State, Event, Save> = {
  initial: [{ _tag: "Clean" }],
  transition(state, event) {
    switch (event._tag) {
      case "Typed":
        return state._tag === "Saving"
          ? [{ ...state, next: event.text }]
          : [{ _tag: "Saving", text: event.text, next: null }, [save(event.text)]];
      case "Saved":
        if (state._tag !== "Saving") return [state];
        return state.next === null
          ? [{ _tag: "Clean" }]
          : [{ _tag: "Saving", text: state.next, next: null }, [save(state.next)]];
      case "SaveFailed":
        return state._tag === "Saving"
          ? [{ _tag: "Failed", text: state.next ?? state.text }]
          : [state];
    }
  },
};

const run = <A>(effect: Effect.Effect<A, unknown, Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(effect).pipe(Effect.timeout("2 seconds")));

const waitFor = (state: SubscriptionRef.SubscriptionRef<State>, tag: State["_tag"]) =>
  SubscriptionRef.changes(state).pipe(
    Stream.filter((value) => value._tag === tag),
    Stream.runHead,
  );

describe("spawn", () => {
  it("finishes a running save while the user keeps typing, then saves the rest", () =>
    run(
      Effect.gen(function* () {
        const saved: string[] = [];
        const gate = yield* Deferred.make<void>();
        const actor = yield* spawn(saver, {
          run: (command) =>
            Deferred.await(gate).pipe(
              Effect.andThen(Effect.sync(() => void saved.push(command.text))),
              Effect.as<Event>({ _tag: "Saved" }),
            ),
          onCrash: (): Event => ({ _tag: "SaveFailed" }),
        });
        yield* actor.send({ _tag: "Typed", text: "a" });
        yield* waitFor(actor.state, "Saving");
        yield* actor.send({ _tag: "Typed", text: "ab" });
        yield* actor.send({ _tag: "Typed", text: "abc" });
        yield* Deferred.succeed(gate, undefined);
        yield* waitFor(actor.state, "Clean");
        expect(saved).toEqual(["a", "abc"]);
      }),
    ));

  it("turns a crashing command into an event", () =>
    run(
      Effect.gen(function* () {
        const actor = yield* spawn(saver, {
          run: () => Effect.die("disk on fire"),
          onCrash: (): Event => ({ _tag: "SaveFailed" }),
        });
        yield* actor.send({ _tag: "Typed", text: "a" });
        yield* waitFor(actor.state, "Failed");
        expect(yield* SubscriptionRef.get(actor.state)).toEqual({ _tag: "Failed", text: "a" });
      }),
    ));

  it("replaces a running command that has the same key", () =>
    run(
      Effect.gen(function* () {
        const done = yield* Deferred.make<string>();
        const timer: Machine<string, string, Command & { _tag: string }> = {
          initial: ["idle"],
          transition: (_state, event) => [event, [{ _tag: event, key: "timer" }]],
        };
        const finished: string[] = [];
        const actor = yield* spawn(timer, {
          run: ({ _tag }) =>
            Effect.sleep("20 millis").pipe(
              Effect.andThen(Effect.sync(() => void finished.push(_tag))),
              Effect.andThen(Deferred.succeed(done, _tag)),
              Effect.asVoid,
            ),
          onCrash: () => "crashed",
        });
        yield* actor.send("first");
        yield* actor.send("second");
        expect(yield* Deferred.await(done)).toBe("second");
        yield* Effect.sleep("40 millis");
        expect(finished).toEqual(["second"]);
        expect(yield* SubscriptionRef.get(actor.state)).toBe("second");
      }),
    ));

  it("stops commands when its scope closes", async () => {
    let interrupted = false;
    await run(
      Effect.gen(function* () {
        const started = yield* Deferred.make<void>();
        const actor = yield* spawn(saver, {
          run: () =>
            Deferred.succeed(started, undefined).pipe(
              Effect.andThen(Effect.never),
              Effect.onInterrupt(() => Effect.sync(() => void (interrupted = true))),
            ),
          onCrash: (): Event => ({ _tag: "SaveFailed" }),
        });
        yield* actor.send({ _tag: "Typed", text: "a" });
        yield* Deferred.await(started);
      }),
    );
    expect(interrupted).toBe(true);
  });
});
