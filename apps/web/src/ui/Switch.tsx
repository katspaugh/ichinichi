import styles from "./Switch.module.css";

export function Switch({ label, isOn, isDisabled = false, onToggle }: {
  readonly label: string;
  readonly isOn: boolean;
  readonly isDisabled?: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className={styles.switch}
      role="switch"
      aria-checked={isOn}
      aria-label={label}
      disabled={isDisabled}
      onClick={onToggle}
    >
      <span className={styles.thumb} />
    </button>
  );
}
