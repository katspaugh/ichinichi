import { useAtomValue } from "@effect/atom-react";
import type { Actor } from "@ichinichi/machine";
import { Context as Services, Effect, type SubscriptionRef } from "effect";
import { Atom } from "effect/reactivity";
import { createContext, useCallback, useContext, type ReactNode } from "react";

const Current = createContext<Services.Context<never> | null>(null);

/** Gives components the services of the app's one runtime. */
export function AppRuntime({
  services,
  children,
}: {
  readonly services: Services.Context<never>;
  readonly children: ReactNode;
}) {
  return <Current value={services}>{children}</Current>;
}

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
