import { useActor, useService } from "../../platform/runtime";
import { Button } from "../../ui/Button";
import { dayName } from "../../ui/dates";
import { explain } from "../../ui/problems";
import { Navigation } from "../navigation";
import styles from "./Messages.module.css";
import { Notices } from "./service";

export function Messages() {
  const [{ keptBoth, problem }, send] = useActor(useService(Notices));
  const [, navigate] = useActor(useService(Navigation));
  const day = keptBoth.at(-1);
  if (!day && !problem) return null;
  return (
    <div className={styles.toast} role="status">
      <span className={styles.message}>
        {day
          ? `${dayName(day)} was changed in two places at once. Both versions are in the note.`
          : problem && explain(problem)}
      </span>
      <div className={styles.actions}>
        {day && (
          <Button onClick={() => navigate({ _tag: "DayOpened", day })}>Show</Button>
        )}
        <Button onClick={() => send({ _tag: "Dismissed" })}>Dismiss</Button>
      </div>
    </div>
  );
}
