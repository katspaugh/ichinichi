import { useVisit } from "../../platform/hooks";
import { useActor, useService } from "../../platform/runtime";
import type { DayExtraProps } from "../../ui/feature";
import { explain } from "../../ui/problems";
import styles from "./DeletedNote.module.css";
import { DeletedNotes } from "./service";

/** Offers to bring back the text that the day had before it was deleted. */
export function DeletedNote({ day }: DayExtraProps) {
  const [state, send] = useActor(useService(DeletedNotes));
  useVisit(
    () => send({ _tag: "DayShown", day }),
    () => send({ _tag: "DayLeft", day }),
  );
  if (state._tag === "Away" || state._tag === "Nothing" || state.day !== day) return null;
  const hasFailed = state._tag === "NotRestored";
  return (
    <span
      className={hasFailed ? `${styles.status} ${styles.error}` : styles.status}
      role={hasFailed ? "alert" : "status"}
    >
      {hasFailed ? `Not restored. ${explain(state.error)}` : "This note was deleted"}
      <button
        type="button"
        className={styles.restoreButton}
        onClick={() => send({ _tag: "RestoreAsked" })}
      >
        {hasFailed ? "Try again" : "Restore"}
      </button>
    </span>
  );
}
