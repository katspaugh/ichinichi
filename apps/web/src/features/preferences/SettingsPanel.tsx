import { ChevronRight, ExternalLink, GitBranch, Info, Monitor, Moon, Shield, Sun, X } from "lucide-react";
import { Fragment, type ComponentType } from "react";
import { useWindowEvent } from "../../platform/hooks";
import { useActor, useService } from "../../platform/runtime";
import { ErrorBoundary } from "../../ui/ErrorBoundary";
import type { Theme } from "./machine";
import { Preferences } from "./service";
import styles from "./SettingsPanel.module.css";

const themes: ReadonlyArray<readonly [Theme, string, typeof Moon]> = [
  ["dark", "Dark", Moon],
  ["light", "Light", Sun],
  ["system", "Auto", Monitor],
];

function Appearance() {
  const [{ theme, weekStart }, send] = useActor(useService(Preferences));
  return (
    <>
      <div className={styles.section}>
        <p className={styles.sectionLabel}>Appearance</p>
        <div className={styles.segmentedControl}>
          {themes.map(([value, label, Icon]) => (
            <button
              key={value}
              className={styles.segmentButton}
              type="button"
              data-active={theme === value}
              aria-pressed={theme === value}
              onClick={() => send({ _tag: "ThemeChosen", theme: value })}
            >
              <Icon className={styles.segmentIcon} />
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className={styles.separator} />
      <div className={styles.section}>
        <p className={styles.sectionLabel}>Calendar</p>
        <div className={styles.toggleRow}>
          <span className={styles.rowLabel}>Week starts with</span>
          <div className={styles.unitToggle}>
            {["Sun", "Mon"].map((label, index) => (
              <button
                key={label}
                className={styles.unitButton}
                type="button"
                data-active={weekStart === index}
                aria-pressed={weekStart === index}
                onClick={() => send({ _tag: "WeekStartChosen", weekStart: index })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}

const commit = typeof __COMMIT_HASH__ === "undefined" ? "unknown" : __COMMIT_HASH__;

function Links() {
  const link = { target: "_blank", rel: "noopener noreferrer", className: styles.linkRow };
  return (
    <div className={styles.linksSection}>
      <a href="https://ichinichi.app/privacy" {...link}>
        <span className={styles.linkLeft}>
          <Shield className={styles.linkIcon} />
          Privacy Policy
        </span>
        <ChevronRight className={styles.linkChevron} />
      </a>
      <a href="https://ichinichi.app/about" {...link}>
        <span className={styles.linkLeft}>
          <Info className={styles.linkIcon} />
          About
        </span>
        <ChevronRight className={styles.linkChevron} />
      </a>
      <a href={`https://github.com/katspaugh/ichinichi/commit/${commit}`} {...link}>
        <span className={styles.linkLeft}>
          <GitBranch className={styles.linkIcon} />
          Version
        </span>
        <span className={styles.linkRight}>
          <span className={styles.hash}>{commit}</span>
          <ExternalLink className={styles.externalIcon} />
        </span>
      </a>
    </div>
  );
}

export function SettingsPanel({
  sections,
}: {
  readonly sections: ReadonlyArray<{ readonly name: string; readonly Section: ComponentType }>;
}) {
  const [{ isPanelOpen }, send] = useActor(useService(Preferences));
  const close = () => send({ _tag: "PanelClosed" });
  useWindowEvent("keydown", (event) => {
    if (event.key === "Escape") close();
  });
  return (
    <div className={styles.root} data-open={isPanelOpen}>
      {isPanelOpen && (
        <button className={styles.overlay} type="button" tabIndex={-1} aria-hidden onClick={close} />
      )}
      <aside
        className={styles.panel}
        data-open={isPanelOpen}
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        inert={!isPanelOpen}
      >
        <div className={styles.header}>
          <h2 className={styles.title}>Settings</h2>
          <button
            className={styles.closeButton}
            type="button"
            onClick={close}
            aria-label="Close settings"
          >
            <X className={styles.closeIcon} />
          </button>
        </div>
        <div className={styles.body}>
          <Appearance />
          <div className={styles.separator} />
          {sections.map(({ name, Section }) => (
            <Fragment key={name}>
              <ErrorBoundary title="These settings are not available">
                <Section />
              </ErrorBoundary>
              <div className={styles.separator} />
            </Fragment>
          ))}
          <Links />
        </div>
      </aside>
    </div>
  );
}
