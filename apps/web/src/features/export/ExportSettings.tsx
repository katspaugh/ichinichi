import { Download } from "lucide-react";
import { useActor, useService } from "../../platform/runtime";
import { dayName } from "../../ui/dates";
import { explain } from "../../ui/problems";
import { describe } from "./collect";
import styles from "./ExportSettings.module.css";
import { buttonLabel, type ExportState } from "./machine";
import { Export } from "./service";

function Outcome({ state }: { readonly state: ExportState }) {
  if (state._tag === "Failed") return <p>{explain(state.error)}</p>;
  if (state._tag !== "Done" || state.missing.length === 0) return null;
  return (
    <>
      <p>
        {state.notes > 0
          ? "These could not be read, so they are not in the export:"
          : "Nothing was exported, because these could not be read:"}
      </p>
      <ul className={styles.list}>
        {state.missing.map((one, index) => (
          <li key={index}>{describe(one, dayName)}</li>
        ))}
      </ul>
    </>
  );
}

export function ExportSettings() {
  const [state, send] = useActor(useService(Export));
  return (
    <div className={styles.section}>
      <p className={styles.sectionLabel}>Data</p>
      <button
        className={styles.actionButton}
        type="button"
        onClick={() => send({ _tag: "Asked" })}
        disabled={state._tag === "Running"}
      >
        <Download className={styles.actionIcon} />
        {buttonLabel(state)}
      </button>
      <div className={styles.hint} role="status">
        <Outcome state={state} />
      </div>
    </div>
  );
}
