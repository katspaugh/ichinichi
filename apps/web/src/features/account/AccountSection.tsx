import { KeyRound, LogIn, LogOut, User } from "lucide-react";
import { useActor, useService } from "../../platform/runtime";
import styles from "./AccountSection.module.css";
import { Accounts } from "./accounts";
import { describe } from "./indicator";
import type { AccountEvent } from "./machine";
import { Preferences } from "../preferences";

/** The account in the settings panel. */
export function AccountSection() {
  const [state, send] = useActor(useService(Accounts));
  const [, prefer] = useActor(useService(Preferences));
  const { scene } = state;
  // The dialog takes over from the panel.
  const go = (event: AccountEvent) => () => {
    prefer({ _tag: "PanelClosed" });
    send(event);
  };
  if (!("account" in scene)) {
    return (
      <button
        type="button"
        className={styles.actionButton}
        data-tone="primary"
        onClick={go({ _tag: "Opened" })}
      >
        <LogIn className={styles.actionIcon} />
        Sign in to sync
      </button>
    );
  }
  return (
    <>
      <div className={styles.userRow}>
        <div className={styles.avatar}>
          <User className={styles.avatarIcon} />
        </div>
        <div className={styles.userInfo}>
          <p className={styles.userEmail}>{scene.account.email}</p>
          <p className={styles.userStatus}>{describe(state)?.label}</p>
        </div>
      </div>
      {scene._tag === "Linked" ? (
        <button
          type="button"
          className={styles.actionButton}
          onClick={go({ _tag: "ChangePasswordAsked" })}
        >
          <KeyRound className={styles.actionIcon} />
          Change password
        </button>
      ) : (
        <button
          type="button"
          className={styles.actionButton}
          data-tone="primary"
          onClick={go({ _tag: "Opened" })}
        >
          <LogIn className={styles.actionIcon} />
          {describe(state)?.label}
        </button>
      )}
      <button
        type="button"
        className={styles.actionButton}
        data-tone="danger"
        onClick={go({ _tag: "SignOutAsked" })}
      >
        <LogOut className={styles.actionIcon} />
        Sign out
      </button>
    </>
  );
}
