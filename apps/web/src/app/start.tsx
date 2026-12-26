import type { StoreError } from "@ichinichi/contracts";
import { Cause, Exit, ManagedRuntime } from "effect";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AppRuntime } from "../platform/runtime";
import { Button } from "../ui/Button";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import styles from "../ui/ErrorBoundary.module.css";
import type { Feature } from "../ui/feature";
import { explain } from "../ui/problems";
import "../styles/theme.css";
import "../styles/reset.css";
import { App } from "./App";
import { mainLayer, type MainServices, type StorageLayer } from "./layer";

function CannotStart({ error }: { readonly error: StoreError | { readonly _tag: "Crashed" } }) {
  return (
    <div className={styles.container}>
      <div className={styles.boundary} role="alert">
        <div className={styles.title}>Ichinichi cannot start</div>
        <div className={styles.description}>{explain(error)}</div>
        <div className={styles.actions}>
          <Button variant="primary" onClick={() => window.location.reload()}>
            Reload
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Starts the app in `element`. Notes are kept in `storage`. */
export async function start(
  element: HTMLElement,
  storage: StorageLayer,
  features: ReadonlyArray<Feature>,
): Promise<ManagedRuntime.ManagedRuntime<MainServices, StoreError>> {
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
