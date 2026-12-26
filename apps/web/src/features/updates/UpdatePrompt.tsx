import { useActor, useService } from "../../platform/runtime";
import { Button } from "../../ui/Button";
import { Updates } from "./service";
import styles from "./UpdatePrompt.module.css";

export function UpdatePrompt() {
  const [state, send] = useActor(useService(Updates));
  if (state._tag === "Current") return null;
  const isUpdating = state._tag === "Updating";
  return (
    <div className={styles.toast} role="status">
      <span className={styles.message}>A new version is available</span>
      <div className={styles.actions}>
        <Button disabled={isUpdating} onClick={() => send({ _tag: "Postponed" })}>
          Later
        </Button>
        <Button variant="primary" disabled={isUpdating} onClick={() => send({ _tag: "Accepted" })}>
          Update
        </Button>
      </div>
    </div>
  );
}
