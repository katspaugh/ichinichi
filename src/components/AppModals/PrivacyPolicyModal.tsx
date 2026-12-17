import { Modal } from "../Modal";
import { ModalCard } from "../ModalCard";
import { Button } from "../Button";
import styles from "./AboutModal.module.css";

interface PrivacyPolicyModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function PrivacyPolicyModal({
  isOpen,
  onClose,
}: PrivacyPolicyModalProps) {
  return (
    <Modal isOpen={isOpen} onClose={onClose}>
      <ModalCard maxWidth="md" className={styles.content}>
        <h2 className={styles.title}>Privacy Policy</h2>
        <p className={styles.subtitle}>
          Notes and images are stored only in this browser. Anyone with access
          to this browser profile can read them.
        </p>
        <ul className={styles.list}>
          <li>No tracking, ads, or analytics.</li>
          <li>Backup files are unencrypted. Keep them somewhere private.</li>
          <li>
            Optional weather uses external location and forecast services.
            Auto-tagging downloads a model and runs on this device.
          </li>
        </ul>
        <Button
          className={styles.closeButton}
          variant="primary"
          onClick={onClose}
        >
          Close
        </Button>
      </ModalCard>
    </Modal>
  );
}
