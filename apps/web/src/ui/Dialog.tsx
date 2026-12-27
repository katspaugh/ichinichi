import type { ReactNode } from "react";
import { useOnShow, useWindowEvent } from "../platform/hooks";
import { Button } from "./Button";
import styles from "./Modal.module.css";
import card from "./ModalCard.module.css";

/** A card above the page. Closes with Escape, the cross, or a click beside it. */
export function Dialog({
  label,
  onClose,
  fillsPhone,
  children,
}: {
  readonly label: string;
  /** Without it the dialog stays, for work that should not be left alone. */
  readonly onClose?: () => void;
  /** Covers the whole screen on phones. */
  readonly fillsPhone?: boolean;
  readonly children: ReactNode;
}) {
  useWindowEvent("keydown", (event) => {
    if (event.key === "Escape") onClose?.();
  });
  const dialog = useOnShow<HTMLDivElement>((element) => {
    const before = document.activeElement;
    element.focus();
    return () => {
      if (before instanceof HTMLElement) before.focus();
    };
  });
  return (
    <div
      className={styles.backdrop}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}
    >
      {onClose && (
        <Button className={styles.closeButton} onClick={onClose} aria-label="Close">
          ✕
        </Button>
      )}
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
