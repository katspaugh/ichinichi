import { useCallback, useEffect, useLayoutEffect, useRef } from "react";

/** Listens on the window while the component is on screen. */
export function useWindowEvent<Type extends keyof WindowEventMap>(
  type: Type,
  listener: (event: WindowEventMap[Type]) => void,
): void {
  const latest = useRef(listener);
  useLayoutEffect(() => void (latest.current = listener));
  useEffect(() => {
    const listen = (event: WindowEventMap[Type]) => latest.current(event);
    window.addEventListener(type, listen);
    return () => window.removeEventListener(type, listen);
  }, [type]);
}

/** Runs `enter` when the component comes on screen, and `leave` when it goes. */
export function useVisit(enter: () => void, leave: () => void): void {
  const latest = useRef({ enter, leave });
  useLayoutEffect(() => void (latest.current = { enter, leave }));
  useEffect(() => {
    latest.current.enter();
    return () => latest.current.leave();
  }, []);
}

/** Runs after the element is on the page, and again when `key` changes. */
export function useOnShow<E extends HTMLElement>(
  show: (element: E) => (() => void) | void,
  key?: unknown,
) {
  const element = useRef<E>(null);
  const latest = useRef(show);
  useLayoutEffect(() => void (latest.current = show));
  useEffect(() => {
    if (element.current) return latest.current(element.current) ?? undefined;
  }, [key]);
  return element;
}

export interface Connection<Value> {
  readonly show: (value: Value) => void;
  readonly disconnect: () => void;
}

/**
 * Hands an element over to code that manages its contents, and keeps that code
 * up to date with `value`. React must not render children into the element.
 */
export function useConnection<E extends HTMLElement, Value, C extends Connection<Value>>(
  connect: (element: E) => C,
  value: Value,
): readonly [ref: (element: E) => () => void, connection: { readonly current: C | null }] {
  const connection = useRef<C | null>(null);
  const latestConnect = useRef(connect);
  const latestValue = useRef(value);
  useLayoutEffect(() => {
    latestConnect.current = connect;
    latestValue.current = value;
    connection.current?.show(value);
  });
  const ref = useCallback((element: E) => {
    const made = latestConnect.current(element);
    connection.current = made;
    made.show(latestValue.current);
    return () => {
      connection.current = null;
      made.disconnect();
    };
  }, []);
  return [ref, connection];
}
