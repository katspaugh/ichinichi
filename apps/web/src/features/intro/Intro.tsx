import { useActor, useService } from "../../platform/runtime";
import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { Navigation } from "../navigation";
import styles from "./Intro.module.css";
import { Preview } from "./Preview";

/** Shown once, on the first visit. */
export function Intro() {
  const [state, send] = useActor(useService(Navigation));
  if (state._tag !== "Year" || !state.intro) return null;
  const close = () => send({ _tag: "IntroClosed" });
  return (
    <Dialog label="Welcome to Ichinichi" onClose={close} fillsPhone>
      <h2 className={styles.title}>Welcome to Ichinichi</h2>
      <p className={styles.helper}>
        A calm place for one note per day. No account required to start.
      </p>
      <div className={styles.preview}>
        <Preview />
      </div>
      <ul className={styles.introList}>
        <li>Your notes are encrypted on this device before storage.</li>
      </ul>
      <div className={styles.choices}>
        <Button className={styles.actionButton} onClick={close}>
          Get started
        </Button>
      </div>
    </Dialog>
  );
}
