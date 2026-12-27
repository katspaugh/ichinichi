import { ChevronRight, ExternalLink, GitBranch, Info, Shield } from "lucide-react";
import { useActor, useService } from "../../platform/runtime";
import { Preferences } from "../preferences";
import styles from "./Links.module.css";
import type { Page } from "./machine";
import { Pages } from "./service";

const pages: ReadonlyArray<readonly [Page, string, typeof Info]> = [
  ["Privacy", "Privacy Policy", Shield],
  ["About", "About", Info],
];

/** Set by the build. */
const version: string = import.meta.env.VITE_COMMIT ?? "unknown";

export function Links() {
  const [, openPage] = useActor(useService(Pages));
  const [, preferences] = useActor(useService(Preferences));
  return (
    <div className={styles.linksSection}>
      {pages.map(([page, label, Icon]) => (
        <button
          key={page}
          className={styles.linkRow}
          type="button"
          onClick={() => {
            preferences({ _tag: "PanelClosed" });
            openPage({ _tag: "Opened", page });
          }}
        >
          <span className={styles.linkLeft}>
            <Icon className={styles.linkIcon} />
            {label}
          </span>
          <ChevronRight className={styles.linkChevron} />
        </button>
      ))}
      <a
        className={styles.linkRow}
        href={`https://github.com/katspaugh/ichinichi/commit/${version}`}
        target="_blank"
        rel="noopener noreferrer"
      >
        <span className={styles.linkLeft}>
          <GitBranch className={styles.linkIcon} />
          Version
        </span>
        <span className={styles.linkRight}>
          <span className={styles.hash}>{version}</span>
          <ExternalLink className={styles.externalIcon} />
        </span>
      </a>
    </div>
  );
}
