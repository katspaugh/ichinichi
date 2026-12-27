import { useActor, useService } from "../../platform/runtime";
import { Button } from "../../ui/Button";
import { Switch } from "../../ui/Switch";
import styles from "./AutoTags.module.css";
import { pendingOf, type On } from "./machine";
import { AutoTags } from "./service";

function statusOf(state: On): string {
  if (state.problem !== null) return `Paused. ${state.problem} What was found is kept.`;
  if (!state.isLoaded) return "Reading your notes…";
  const pending = pendingOf(state).length;
  if (pending === 0) return "Up to date. Found days are estimates.";
  const total = [...state.entries.values()].filter(({ text }) => text !== "").length;
  return `Looking at note ${total - pending + 1} of ${total}`;
}

/** The user agrees here, or takes it back. */
export function AutoTagsSettings() {
  const [state, send] = useActor(useService(AutoTags));
  const isOn = state._tag === "On";
  return (
    <div className={styles.section}>
      <p className={styles.sectionLabel}>Activity tags</p>
      <div className={styles.row}>
        <span>Find activities in notes</span>
        <Switch
          label="Find activities in notes"
          isOn={isOn}
          onToggle={() => send({ _tag: isOn ? "Disabled" : "Enabled" })}
        />
      </div>
      <p className={styles.help}>
        A model runs on this device and understands English. About 90 MB are downloaded from
        Hugging Face once you switch this on. Your notes stay on this device.
      </p>
      {isOn && (
        <p className={styles.help}>
          <span role="status">{statusOf(state)}</span>
          {state.problem === null && state.running && (
            <span className={styles.detail}>{state.message || "Starting…"}</span>
          )}
        </p>
      )}
      {isOn && state.problem !== null && (
        <Button onClick={() => send({ _tag: "Retry" })}>Try again</Button>
      )}
    </div>
  );
}
