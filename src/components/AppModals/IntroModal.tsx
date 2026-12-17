import { Modal } from "../Modal";
import { ModalCard } from "../ModalCard";
import { Button } from "../Button";
import { IntroPreview } from "./IntroPreview";
import styles from "../VaultPanel/VaultPanel.module.css";

interface IntroModalProps {
  isOpen: boolean;
  onDismiss: () => void;
}

export function IntroModal({ isOpen, onDismiss }: IntroModalProps) {
  return (
    <Modal isOpen={isOpen} onClose={onDismiss}>
      <ModalCard maxWidth="md" fullScreenMobile>
        <h2 className={styles.title}>Welcome to Ichinichi</h2>
        <p className={styles.helper}>
          A calm place for one note per day. No account needed.
        </p>
        <IntroPreview />
        <ul className={styles.introList}>
          <li>Notes and images stay in this browser.</li>
          <li>
            Save a backup in Settings before clearing browser data or moving to
            another device.
          </li>
        </ul>
        <div className={styles.choices}>
          <Button
            className={styles.actionButton}
            variant="primary"
            onClick={onDismiss}
          >
            Open calendar
          </Button>
        </div>
      </ModalCard>
    </Modal>
  );
}
