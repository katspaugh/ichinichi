import { useAtomValue } from "@effect/atom-react";
import type { Actor } from "@ichinichi/machine";
import { Context as Services, Effect, type SubscriptionRef } from "effect";
import { Atom } from "effect/reactivity";
import { createContext, useCallback, useContext } from "react";

/** The services of the running app. Set by `AppRuntime`. */
export const Current = createContext<Services.Context<never> | null>(null);

/** A service from the runtime. Throws if no layer provides it. */
export function useService<Id, Service>(key: Services.Key<Id, Service>): Service {
  const services = useContext(Current);
  if (!services) throw new Error("No runtime above this component");
  return Services.getUnsafe(services, key);
}

const atoms = new WeakMap<object, Atom.Atom<unknown>>();

/** One atom per ref, so that components which read it share a subscription. */
function atomOf<A>(ref: SubscriptionRef.SubscriptionRef<A>): Atom.Atom<A> {
  const known = atoms.get(ref) as Atom.Atom<A> | undefined;
  if (known) return known;
  const atom = Atom.subscriptionRef(ref);
  atoms.set(ref, atom);
  return atom;
}

/** The state of a machine, and a function that sends it an event. */
export function useActor<State, Event>(
  actor: Actor<State, Event>,
): readonly [state: State, send: (event: Event) => void] {
  const send = useCallback((event: Event) => Effect.runSync(actor.send(event)), [actor]);
  return [useAtomValue(atomOf(actor.state)), send];
}

/** A part of a machine's state. Draws only when that part changes. `select` must be stable. */
export function useActorPart<State, Event, Part>(
  actor: Actor<State, Event>,
  select: (state: State) => Part,
): Part {
  return useAtomValue(atomOf(actor.state), select);
}
