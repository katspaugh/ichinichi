import type { Context } from "effect";
import type { ReactNode } from "react";
import { Current } from "./runtime";

/** Gives components the services of the app's one runtime. */
export function AppRuntime({
  services,
  children,
}: {
  readonly services: Context.Context<never>;
  readonly children: ReactNode;
}) {
  return <Current value={services}>{children}</Current>;
}
