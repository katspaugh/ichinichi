import type { Day } from "@ichinichi/core";
import { Menu } from "lucide-react";
import type { ReactNode } from "react";
import { DayLayout, YearSwitch, YearView } from "../features/calendar";
import { DayEditor, type DayParts } from "../features/editor";
import { Navigation } from "../features/navigation";
import { Preferences, SettingsPanel } from "../features/preferences";
import { useActor, useService } from "../platform/runtime";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import type { Feature, MarksFor } from "../ui/feature";
import styles from "./App.module.css";
import { Logo } from "./Logo";
import header from "./Header.module.css";

type Features = ReadonlyArray<Feature>;

type WithMarks = (marksFor: MarksFor) => ReactNode;
const noMarks: MarksFor = () => [];

/** Calls the hook of one feature, and adds its dots to those that are there. */
function MarksOf({ useMarks, before, children }: {
  readonly useMarks: () => MarksFor;
  readonly before: MarksFor;
  readonly children: WithMarks;
}) {
  const marksFor = useMarks();
  return children((day, types) => {
    try {
      return [...before(day, types), ...marksFor(day, types)];
    } catch (error) {
      console.error(error);
      return before(day, types);
    }
  });
}

/** Draws `children` with the dots of all features, without those that fail. */
function Marks({ features, before = noMarks, children }: {
  readonly features: Features;
  readonly before?: MarksFor;
  readonly children: WithMarks;
}): ReactNode {
  const [first, ...rest] = features;
  if (!first) return children(before);
  const others = (marksFor: MarksFor) => (
    <Marks features={rest} before={marksFor}>
      {children}
    </Marks>
  );
  if (!first.useMarks) return others(before);
  return (
    <ErrorBoundary title="Not available" fallback={others(before)}>
      <MarksOf useMarks={first.useMarks} before={before}>
        {others}
      </MarksOf>
    </ErrorBoundary>
  );
}

function Header({ features, children }: { readonly features: Features; readonly children: ReactNode }) {
  const [state, navigate] = useActor(useService(Navigation));
  const [, prefer] = useActor(useService(Preferences));
  return (
    <header className={header.header}>
      <div className={header.headerLeft}>
        <Logo
          onClick={state._tag === "Day" ? () => navigate({ _tag: "YearOpened" }) : undefined}
        />
      </div>
      {children && <div className={header.headerCenter}>{children}</div>}
      <div className={header.headerRight}>
        {features.map(
          ({ name, HeaderAction }) =>
            HeaderAction && (
              <ErrorBoundary key={name} title="Not available">
                <HeaderAction />
              </ErrorBoundary>
            ),
        )}
        <button
          type="button"
          className={header.menuButton}
          onClick={() => prefer({ _tag: "PanelOpened" })}
          aria-label="Open settings"
        >
          <Menu className={header.menuIcon} />
        </button>
      </div>
    </header>
  );
}

function DayScreen({ day, features, marksFor }: {
  readonly day: Day;
  readonly features: Features;
  readonly marksFor: MarksFor;
}) {
  const header: DayParts["header"] = (note) =>
    features.map(({ name, DayHeader }) =>
      DayHeader ? (
        <ErrorBoundary key={name} title="Not available">
          <DayHeader day={day} note={note} />
        </ErrorBoundary>
      ) : null,
    );
  const extras: DayParts["extras"] = (note, addToNewEntry) =>
    features.map(({ name, DayExtra }) =>
      DayExtra ? (
        <ErrorBoundary key={name} title="Not available">
          <DayExtra day={day} note={note} addToNewEntry={addToNewEntry} />
        </ErrorBoundary>
      ) : null,
    );
  return (
    <DayLayout day={day} marksFor={marksFor}>
      <ErrorBoundary key={day} title="This day could not be shown">
        <DayEditor day={day} header={header} extras={extras} />
      </ErrorBoundary>
    </DayLayout>
  );
}

export function App({ features }: { readonly features: Features }) {
  const [state] = useActor(useService(Navigation));
  return (
    <div className={styles.root}>
      <Header features={features}>
        {state._tag === "Year" && <YearSwitch year={state.year} />}
      </Header>
      <div className={styles.content}>
        <Marks features={features}>
          {(marksFor) => (
            <ErrorBoundary title="This page could not be shown">
              {state._tag === "Year" ? (
                <YearView year={state.year} marksFor={marksFor} />
              ) : (
                <DayScreen day={state.day} features={features} marksFor={marksFor} />
              )}
            </ErrorBoundary>
          )}
        </Marks>
      </div>
      <SettingsPanel
        sections={features.flatMap(({ name, SettingsSection: Section }) =>
          Section ? [{ name, Section }] : [],
        )}
      />
      {features.map(
        ({ name, Overlay }) =>
          Overlay && (
            <ErrorBoundary key={name} title="Not available">
              <Overlay />
            </ErrorBoundary>
          ),
      )}
    </div>
  );
}
