import type { ReactNode } from "react";
import { OpenDialog, useIsDialogOpen } from "../platform/dialogs";
import { useOnShow, useWindowEvent } from "../platform/hooks";
import { Button } from "./Button";
import styles from "./Modal.module.css";
import card from "./ModalCard.module.css";

interface DialogProps {
  readonly label: string;
  readonly onClose: () => void;
  /** Covers the whole screen on phones. */
  readonly fillsPhone?: boolean;
  /** For a dialog that nobody asked for: it is not drawn while any other is open. */
  readonly canWait?: boolean;
  readonly children: ReactNode;
}

/** A card above the page. Closes with Escape, the cross, or a click beside it. */
export function Dialog(props: DialogProps) {
  const isOtherOpen = useIsDialogOpen();
  return props.canWait && isOtherOpen ? null : <Card {...props} />;
}

function Card({ label, onClose, fillsPhone, canWait, children }: DialogProps) {
  useWindowEvent("keydown", (event) => {
    if (event.key === "Escape") onClose();
  });
  const dialog = useOnShow<HTMLDivElement>((element) => {
    const before = document.activeElement;
    element.focus();
    return () => {
      // Unless another dialog has taken the focus, before which this one gave way.
      const now = document.activeElement;
      const isFree = now === null || now === document.body || element.contains(now);
      if (isFree && before instanceof HTMLElement) before.focus();
    };
  });
  return (
    <div
      className={styles.backdrop}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {!canWait && <OpenDialog />}
      <Button className={styles.closeButton} onClick={onClose} aria-label="Close">
        ✕
      </Button>
      <div className={card.container} data-full-screen-mobile={fillsPhone}>
        <div
          ref={dialog}
          className={card.card}
          role="dialog"
          aria-modal="true"
          aria-label={label}
          tabIndex={-1}
          data-max-width="md"
          data-full-screen-mobile={fillsPhone}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
