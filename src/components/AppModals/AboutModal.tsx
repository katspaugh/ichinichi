import { Github } from "lucide-react";
import { Modal } from "../Modal";
import { ModalCard } from "../ModalCard";
import { Button } from "../Button";
import { IntroPreview } from "./IntroPreview";
import styles from "./AboutModal.module.css";

interface AboutModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function AboutModal({ isOpen, onClose }: AboutModalProps) {
  return (
    <Modal isOpen={isOpen} onClose={onClose}>
      <ModalCard maxWidth="md" className={styles.content}>
        <h2 className={styles.title}>About Ichinichi</h2>
        <p className={styles.subtitle}>
          A calm place for one note per day. No account needed.
        </p>
        <IntroPreview className={styles.preview} />
        <ul className={styles.list}>
          <li>Notes and images stay in this browser.</li>
          <li>
            Save a backup in Settings before clearing browser data or moving to
            another device.
          </li>
        </ul>
        <a
          className={styles.builder}
          href="https://github.com/katspaugh/ichinichi"
          target="_blank"
          rel="noopener noreferrer"
        >
          <Github className={styles.builderIcon} />
          <span>Built by katspaugh</span>
        </a>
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
