import { ChevronRight, Info, Shield } from "lucide-react";
import { useActor, useService } from "../../platform/runtime";
import { Preferences } from "../preferences";
import styles from "./Links.module.css";
import type { Page } from "./machine";
import { Pages } from "./service";
import { Version } from "./Version";

const pages: ReadonlyArray<readonly [Page, string, typeof Info]> = [
  ["Privacy", "Privacy Policy", Shield],
  ["About", "About", Info],
];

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
      <Version commit={import.meta.env.VITE_COMMIT ?? "unknown"} />
    </div>
  );
}
