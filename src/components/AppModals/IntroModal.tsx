import { Modal } from "../Modal";
import { ModalCard } from "../ModalCard";
import { Button } from "../Button";
import { IntroPreview } from "./IntroPreview";
import styles from "../VaultPanel/VaultPanel.module.css";

interface IntroModalProps {
  isOpen: boolean;
  onDismiss: () => void;
  onSetupSync?: () => void;
}

export function IntroModal({
  isOpen,
  onDismiss,
  onSetupSync,
}: IntroModalProps) {
  return (
    <Modal isOpen={isOpen} onClose={onDismiss}>
      <ModalCard maxWidth="md" fullScreenMobile>
        <h2 className={styles.title}>Welcome to Ichinichi</h2>
        <p className={styles.helper}>
          A calm place for one note per day. No account required to start.
        </p>
        <IntroPreview />
        <ul className={styles.introList}>
          <li>Your notes are stored on this device, without encryption.</li>
          {onSetupSync && (
            <li>Sync is optional. Notes are encrypted before they are uploaded.</li>
          )}
        </ul>
        <div className={styles.choices}>
          {onSetupSync && (
            <Button
              className={styles.actionButton}
              variant="primary"
              onClick={() => {
                onDismiss();
                onSetupSync();
              }}
            >
              Sign in / sign up
            </Button>
          )}
          <Button
            className={styles.actionButton}
            variant="ghost"
            onClick={onDismiss}
          >
            {onSetupSync ? "Maybe later" : "Get started"}
          </Button>
        </div>
      </ModalCard>
    </Modal>
  );
}
