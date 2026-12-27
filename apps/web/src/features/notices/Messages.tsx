import { useActor, useService } from "../../platform/runtime";
import { Button } from "../../ui/Button";
import { dayName } from "../../ui/dates";
import { explain } from "../../ui/problems";
import { Navigation } from "../navigation";
import styles from "./Messages.module.css";
import { Notices } from "./service";

export function Messages() {
  const [{ keptBoth, problem, notAdded, notSaved }, send] = useActor(useService(Notices));
  const [place, navigate] = useActor(useService(Navigation));
  // The open day says so itself.
  const unsaved = [...notSaved].find(([one]) => place._tag !== "Day" || place.day !== one);
  if (unsaved) {
    const [lost, error] = unsaved;
    return (
      <div className={styles.toast} role="alert">
        <span className={styles.message}>
          {dayName(lost)} is not saved. {explain(error)}
        </span>
        <div className={styles.actions}>
          <Button onClick={() => navigate({ _tag: "DayOpened", day: lost })}>Show</Button>
        </div>
      </div>
    );
  }
  if (notAdded) {
    const names = notAdded.names.map((name) => `“${name}”`).join(", ");
    return (
      <div className={styles.toast} role="alert">
        <span className={styles.message}>
          Not added: {names}. {explain(notAdded.error)}
        </span>
        <div className={styles.actions}>
          <Button onClick={() => send({ _tag: "Dismissed" })}>Dismiss</Button>
        </div>
      </div>
    );
  }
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
