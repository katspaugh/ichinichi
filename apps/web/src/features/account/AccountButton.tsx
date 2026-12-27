import { useActor, useService } from "../../platform/runtime";
import styles from "./AccountButton.module.css";
import { Accounts } from "./accounts";
import { describe } from "./indicator";

/** Says how sync is doing. A click syncs, or shows what is in the way. */
export function AccountButton() {
  const [state, send] = useActor(useService(Accounts));
  const indicator = describe(state);
  // Takes its place from the start, so that nothing moves.
  if (!indicator) return <span className={styles.indicator} data-hidden />;
  const { label, tone, detail } = indicator;
  return (
    <button
      type="button"
      className={styles.indicator}
      data-tone={tone}
      title={detail}
      onClick={() => send({ _tag: "SyncClicked" })}
    >
      {tone === "Busy" && <span className={styles.spinner} />}
      <span aria-live="polite">{label}</span>
    </button>
  );
}
