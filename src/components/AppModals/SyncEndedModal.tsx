import { Button } from "../Button";
import { Modal } from "../Modal";
import { ModalCard } from "../ModalCard";
import styles from "./AboutModal.module.css";

interface SyncEndedModalProps {
  onDismiss: () => void;
  onBackup: () => void;
}

export function SyncEndedModal({ onDismiss, onBackup }: SyncEndedModalProps) {
  return (
    <Modal isOpen onClose={onDismiss}>
      <ModalCard maxWidth="sm">
        <div role="dialog" aria-modal="true" aria-labelledby="sync-ended-title">
          <h2 id="sync-ended-title" className={styles.title}>
            A note about sync
          </h2>
          <p className={styles.subtitle}>
            We’ve turned off cloud sync for Ichinichi. From now on, your notes
            and images stay in the browser where you add them.
          </p>
          <p className={styles.list}>
            If you’ve been writing on more than one device, please save a backup
            on each one. You might have notes on one device that never made it
            to the others.
          </p>
          <div className={styles.actions}>
            <Button onClick={onBackup}>Backup settings</Button>
            <Button variant="primary" autoFocus onClick={onDismiss}>
              Got it
            </Button>
          </div>
        </div>
      </ModalCard>
    </Modal>
  );
}
