// @vitest-environment jsdom
import { spawn, type Actor, type Machine } from "@ichinichi/machine";
import { act, cleanup, render, screen } from "@testing-library/react";
import { Context, Effect, Layer, ManagedRuntime } from "effect";
import { afterEach, expect, it } from "vitest";
import { AppRuntime } from "../../src/platform/AppRuntime";
import { useActor, useService } from "../../src/platform/runtime";

class Counter extends Context.Service<Counter, Actor<number, "Up">>()("test/Counter") {}
const machine: Machine<number, "Up", never> = {
  initial: [0],
  transition: (count) => [count + 1],
};
const counter = Layer.effect(
  Counter,
  spawn(machine, { run: () => Effect.void, onCrash: () => "Up" }),
);

function View() {
  const [count, send] = useActor(useService(Counter));
  return <button onClick={() => send("Up")}>{count}</button>;
}

afterEach(cleanup);

it("shows a machine's state and sends it events", async () => {
  const runtime = ManagedRuntime.make(counter);
  const services = await runtime.runPromise(runtime.contextEffect);
  render(
    <AppRuntime services={services}>
      <View />
      <View />
    </AppRuntime>,
  );
  const [first, second] = screen.getAllByRole("button");
  await act(async () => first.click());
  await act(async () => second.click());
  expect([first.textContent, second.textContent]).toEqual(["2", "2"]);
  await runtime.dispose();
});
