import type { SyncProblem, SyncState } from "@ichinichi/sync";
import type { AccountState } from "./machine";

export interface Indicator {
  readonly label: string;
  readonly tone: "Good" | "Bad" | "Offline" | "Busy" | "Plain";
  /** What is going on, and what the user can do about it. */
  readonly detail: string;
}

type Status = Pick<AccountState, "sync" | "left">;

/** Every note is on the server, as far as the last look at it can tell. */
export const isInOrder = ({ sync, left }: Status): boolean =>
  sync?._tag === "Idle" && sync.problems.length === 0 && sync.unsynced === 0 && left === 0;

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

function explainProblem(problem: SyncProblem): string {
  switch (problem._tag) {
    case "Refused":
      return problem.item === null
        ? "The server refused to send your notes. Reload the page. If that does not help, try again later."
        : "The server refused a note or an image. Edit that note, or reload the page and try again.";
    case "KeepsFailing":
      return "A note or an image keeps failing to upload. A better connection may help. It is tried again by itself.";
    case "LostByServer":
      return "The server has lost a note that it had before. Your copy is safe here. Keep it, for example by copying the text.";
    case "Unmerged":
      return "A note from another device cannot be opened here. Reload the page to update the app, then sync again.";
    case "Damaged":
      return "Something stored on this device is damaged and cannot be synced. Nothing was deleted. Export your notes in the settings to see what is missing, and look for it on your other devices.";
    case "StoreFailed":
      return problem.error._tag === "StoreFull"
        ? "This device is out of space. Free some, then sync again."
        : "This browser could not read or store your notes. Reload the page.";
    case "Crashed":
      return "Something went wrong in the app. Reload the page.";
  }
}

const unsyncedText = (count: number) =>
  count > 0 ? `${plural(count, "note is", "notes are")} not synced yet. ` : "";

/** About notes of the account that are on this device, but not among those on screen. */
function explainLeft(left: AccountState["left"]): string {
  if (left === 0 || left === "Looking") return "";
  if (left === null) {
    return "Older notes on this device could not be looked at. Reload the page to try again.";
  }
  return `${plural(left, "older note or image", "older notes or images")} on this device could not be read, so nobody knows whether the server has them. Nothing was deleted. Reload the page to try again, or look for them on your other devices.`;
}

function describeSync({ sync, left }: Status): Indicator {
  if (isInOrder({ sync, left })) {
    return { label: "Synced", tone: "Good", detail: "All your notes are synced." };
  }
  if (isInOrder({ sync, left: 0 })) {
    return left === "Looking"
      ? { label: "Syncing...", tone: "Busy", detail: "This device is being searched for older notes." }
      : { label: "Not synced", tone: "Bad", detail: explainLeft(left) };
  }
  const now = describeEngine(sync);
  return { ...now, detail: `${now.detail} ${explainLeft(left)}`.trim() };
}

function describeEngine(sync: SyncState | null): Indicator {
  switch (sync?._tag) {
    case undefined:
      return { label: "Connecting...", tone: "Busy", detail: "Sync is starting." };
    case "Standby":
      return {
        label: "Other tab",
        tone: "Plain",
        detail:
          "Another tab of this browser does the syncing. Look there to see whether all is synced, or close it to sync here.",
      };
    case "Pending":
      return {
        label: "Saved",
        tone: "Plain",
        detail: "What you write is saved on this device. It is synced as soon as you pause.",
      };
    case "Syncing":
      return { label: "Syncing...", tone: "Busy", detail: "Your notes are being synced." };
    case "Waiting":
      return {
        label: "Offline",
        tone: "Offline",
        detail:
          "The server cannot be reached. Your notes are saved on this device, and sync goes on by itself once there is a connection.",
      };
    case "SignedOut":
      return {
        label: "Sign in",
        tone: "Bad",
        detail: "You have been signed out. Sign in again to go on syncing. Your notes are saved on this device.",
      };
    case "Stopped":
      return {
        label: "Sync stopped",
        tone: "Bad",
        detail:
          sync.error._tag === "StoreOutdated"
            ? "A newer version of the app is open in another tab. Copy anything unsaved, then reload this page."
            : "Another tab runs an older version of the app. Close it, then reload this page.",
      };
    case "Idle": {
      const reasons = [...new Set(sync.problems.map(explainProblem))];
      return {
        label: "Not synced",
        tone: "Bad",
        detail:
          unsyncedText(sync.unsynced) +
          (reasons.join(" ") || "Press the button to try again."),
      };
    }
  }
}

/** What the header says about the account and sync. Null while the app is starting. */
export function describe({ scene, sync, left }: AccountState): Indicator | null {
  switch (scene._tag) {
    case "Starting":
      return null;
    // Seen only if the browser asked about unsaved text, and the user stayed.
    case "Leaving":
      return {
        label: "Reload",
        tone: "Bad",
        detail: "This page has to be loaded again to show the right notes.",
      };
    case "SignedOut":
    case "Returning":
      return { label: "Sign in", tone: "Plain", detail: "Sync your notes across devices." };
    case "Linked":
      return describeSync({ sync, left });
    case "SignOut":
      return describe({ scene: scene.back, sync, isOpen: true, left, bringsOld: false });
    case "EmailSent":
      return { label: "Check email", tone: "Plain", detail: "We have sent you an email." };
    case "Finding":
    case "Storing":
    case "Preparing":
    case "Moving":
      if (!scene.error) return { label: "Connecting...", tone: "Busy", detail: "Sync is being set up." };
      break;
    case "PasswordNeeded":
      // Sync works or worked, but the account has moved on or the session has ended.
      if (!sync) break;
      return {
        label: "Sign in",
        tone: "Bad",
        detail: "Enter your password to go on syncing. Your notes are saved on this device.",
      };
    default:
  }
  return {
    label: "Finish setup",
    tone: "Bad",
    detail: "Sync is not set up yet. Your notes are only on this device.",
  };
}
