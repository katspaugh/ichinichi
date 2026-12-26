import styles from "./Header.module.css";

export function Logo({ onClick }: { readonly onClick?: () => void }) {
  const content = (
    <>
      <div className={styles.logoIcon}>
        <svg width="24" height="22" viewBox="0 0 24 22" fill="none" aria-hidden="true">
          <g transform="translate(0, 4) rotate(-6, 9, 9)">
            <rect width="18" height="18" rx="3" fill="#FFFFFF" />
            <rect x="4" y="5" width="10" height="1.5" rx="0.75" fill="#A1A1AA" />
            <rect x="4" y="8.5" width="8" height="1" rx="0.5" fill="#D4D4D8" />
          </g>
          <circle cx="19" cy="5" r="5" fill="#FCD34D" />
        </svg>
      </div>
      <span className={styles.appName} lang="ja" title="ichinichi">
        いちにち
      </span>
    </>
  );
  if (!onClick) return <div className={styles.appLogo}>{content}</div>;
  return (
    <button type="button" className={styles.appLogo} onClick={onClick} aria-label="Go to year view">
      {content}
    </button>
  );
}
