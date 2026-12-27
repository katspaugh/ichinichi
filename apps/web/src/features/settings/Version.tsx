import { ExternalLink, GitBranch } from "lucide-react";
import styles from "./Links.module.css";

/** Links to the commit that the app was built from, if the build could tell. */
export function Version({ commit }: { readonly commit: string }) {
  const isKnown = /^[0-9a-f]{7,40}$/.test(commit);
  const label = (
    <>
      <span className={styles.linkLeft}>
        <GitBranch className={styles.linkIcon} />
        Version
      </span>
      <span className={styles.linkRight}>
        <span className={styles.hash}>{commit}</span>
        {isKnown && <ExternalLink className={styles.externalIcon} />}
      </span>
    </>
  );
  if (!isKnown) return <div className={styles.versionRow}>{label}</div>;
  return (
    <a
      className={styles.linkRow}
      href={`https://github.com/katspaugh/ichinichi/commit/${commit}`}
      target="_blank"
      rel="noopener noreferrer"
    >
      {label}
    </a>
  );
}
