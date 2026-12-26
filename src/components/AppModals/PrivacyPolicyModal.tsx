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
          Ichinichi stores your notes on this device, without encryption, and
          encrypts them before any upload.
        </p>
        <ul className={styles.list}>
          <li>No tracking, ads, or analytics.</li>
          <li>Your data stays on device unless you enable sync.</li>
          <li>
            With sync on, note text, weather and photos are encrypted before
            upload. Note dates and photo details, such as file names, are not.
          </li>
        </ul>
        <Button className={styles.closeButton} variant="primary" onClick={onClose}>
          Close
        </Button>
      </ModalCard>
    </Modal>
  );
}
