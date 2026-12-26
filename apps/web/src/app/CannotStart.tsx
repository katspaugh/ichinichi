import { Button } from "../ui/Button";
import styles from "../ui/ErrorBoundary.module.css";
import { explain } from "../ui/problems";

export function CannotStart({ error }: { readonly error: { readonly _tag: string } }) {
  return (
    <div className={styles.container}>
      <div className={styles.boundary} role="alert">
        <div className={styles.title}>Ichinichi cannot start</div>
        <div className={styles.description}>{explain(error)}</div>
        <div className={styles.actions}>
          <Button variant="primary" onClick={() => window.location.reload()}>
            Reload
          </Button>
        </div>
      </div>
    </div>
  );
}
