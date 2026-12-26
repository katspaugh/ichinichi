import type { StoreError } from "@ichinichi/contracts";
import { Cause, Exit, ManagedRuntime } from "effect";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { applyStoredTheme } from "../features/preferences";
import { AppRuntime } from "../platform/AppRuntime";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import type { Feature } from "../ui/feature";
import "../styles/theme.css";
import "../styles/reset.css";
import { App } from "./App";
import { CannotStart } from "./CannotStart";
import { mainLayer, type MainServices, type StorageLayer } from "./layer";

/** Starts the app in `element`. Notes are kept in `storage`. */
export async function start(
  element: HTMLElement,
  storage: StorageLayer,
  features: ReadonlyArray<Feature>,
): Promise<ManagedRuntime.ManagedRuntime<MainServices, StoreError>> {
  applyStoredTheme();
  const runtime = ManagedRuntime.make(mainLayer(storage, features));
  const root = createRoot(element);
  const built = await runtime.runPromiseExit(runtime.contextEffect);
  root.render(
    <StrictMode>
      {Exit.isSuccess(built) ? (
        <ErrorBoundary title="Ichinichi ran into a problem">
          <AppRuntime services={built.value}>
            <App features={features} />
          </AppRuntime>
        </ErrorBoundary>
      ) : (
        <CannotStart
          error={
            built.cause.reasons.find(Cause.isFailReason)?.error ?? { _tag: "Crashed" as const }
          }
        />
      )}
    </StrictMode>,
  );
  // Colours should not fade in while the page appears.
  requestAnimationFrame(() => document.documentElement.classList.remove("no-transition"));
  return runtime;
}
