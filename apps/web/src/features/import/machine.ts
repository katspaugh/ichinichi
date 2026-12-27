import type { RemoteError } from "@ichinichi/contracts";
import { isBlank } from "@ichinichi/core";
import type {
  OldDevice,
  OldJournal,
  Progress,
  Report,
  Traces,
  WrongSignIn,
} from "@ichinichi/legacy-import";
import type { Machine, Step } from "@ichinichi/machine";
import type { Redacted } from "effect";

export interface SignIn {
  readonly email: string;
  readonly password: Redacted.Redacted<string>;
}

/** What the user can bring over, while they decide. */
export interface Choosing {
  readonly _tag: "Choosing";
  /** Null if the browser does not show the old app's data. */
  readonly device: OldDevice | null;
  readonly cloud: OldJournal | null;
  /** The id of the account that the user signed in to, also while `cloud` is to be read again. */
  readonly account: string | null;
  /** Whether to copy a journal, by its id, where the user changed what is suggested. */
  readonly picked: Readonly<Record<string, boolean>>;
  readonly busy: "Unlocking" | "SigningIn" | null;
  readonly problem:
    | "WrongLocalPassword"
    | "DeviceNotRead"
    | WrongSignIn["_tag"]
    | RemoteError["_tag"]
    | "Crashed"
    | null;
  /**
   * What the app offered by itself: to copy this device's notes, or, if somebody had an
   * account here, those of that. Null if the user came here through the settings.
   */
  readonly offer: "Notes" | "Account" | null;
}

/** Journals that the user did not choose. */
type LeftOut = ReadonlyArray<JournalChoice>;

/**
 * What this browser remembers of earlier starts. Begun: the import did not reach its end.
 * Settled: it was declined, or finished with something left that another try may bring over.
 * Copied: there is no more to copy. DeviceCopied: the same, but nobody signed in to an old
 * account. Null: none of these.
 */
export type Mark = "Settled" | "Copied" | "DeviceCopied" | "Begun" | null;
type Unsettled = "Begun" | null;

/** What may be remembered if all that was chosen is copied. */
type Goal = "Settled" | "Copied" | "DeviceCopied";

export type ImportState =
  /** Nothing is on screen in this state and the next two. No answer is remembered here. */
  | { readonly _tag: "Unasked"; readonly mark: Unsettled }
  | { readonly _tag: "Searching"; readonly mark: Unsettled }
  | { readonly _tag: "Reading"; readonly traces: Traces; readonly mark: Unsettled }
  | { readonly _tag: "Closed" }
  | { readonly _tag: "Looking" }
  | Choosing
  /** Cannot be closed, so that nobody thinks it has stopped. */
  | { readonly _tag: "Importing"; readonly progress: Progress; readonly leftOut: LeftOut; readonly goal: Goal }
  /** `isAll`: another try would bring nothing. */
  | { readonly _tag: "Finished"; readonly report: Report; readonly leftOut: LeftOut; readonly isAll: boolean }
  | { readonly _tag: "Crashed" };

export type ImportEvent =
  /** The app is on screen, so looking for old notes no longer holds it up. */
  | { readonly _tag: "Drawn" }
  | { readonly _tag: "TracesFound"; readonly traces: Traces | null }
  | { readonly _tag: "Opened" }
  /** Closed without an answer, perhaps by accident. */
  | { readonly _tag: "Closed" }
  /** "Not now". */
  | { readonly _tag: "Declined" }
  | { readonly _tag: "DeviceRead"; readonly device: OldDevice | null }
  | { readonly _tag: "UnlockAsked"; readonly password: Redacted.Redacted<string> }
  | { readonly _tag: "SignInAsked"; readonly signIn: SignIn }
  | { readonly _tag: "SignedIn"; readonly cloud: OldJournal }
  | { readonly _tag: "SignInFailed"; readonly error: WrongSignIn | RemoteError }
  /** Rather than to sign in. */
  | { readonly _tag: "DeviceChosen" }
  /** The user has signed in with an old account, and expects its notes here. */
  | { readonly _tag: "Arrived"; readonly device: OldDevice | null; readonly cloud: OldJournal }
  | { readonly _tag: "JournalToggled"; readonly id: string }
  | { readonly _tag: "ImportAsked" }
  | { readonly _tag: "Progressed"; readonly progress: Progress }
  | { readonly _tag: "Imported"; readonly report: Report }
  | { readonly _tag: "StepCrashed" };

export type ImportCommand =
  | { readonly _tag: "FindTraces" }
  | { readonly _tag: "Remember"; readonly mark: NonNullable<Mark> }
  | {
      readonly _tag: "ReadDevice";
      readonly key: "read";
      readonly password: Redacted.Redacted<string> | null;
    }
  | {
      readonly _tag: "ReadCloud";
      readonly key: "read";
      readonly signIn: SignIn;
      readonly device: OldDevice | null;
    }
  | { readonly _tag: "Import"; readonly journals: ReadonlyArray<OldJournal> };

/** How much there is. Copies of the same day or image count once. */
export interface Found {
  /** With text. */
  readonly days: number;
  /** Whose notes were deleted in the old app. */
  readonly deleted: number;
  readonly images: number;
  /** Notes that cannot be read. */
  readonly unread: number;
  /** Notes whose text this device does not have. */
  readonly onlyInCloud: number;
  /** Parts of the old storage that could not be opened. */
  readonly databases: number;
}

export function found(journals: ReadonlyArray<OldJournal>): Found {
  const notes = journals
    .flatMap((journal) => journal.notes)
    .filter(({ blocks }) => !isBlank(blocks));
  const live = new Set(notes.flatMap(({ day, isDeleted }) => (isDeleted ? [] : [day])));
  const readable = new Set<string>(notes.map(({ day }) => day));
  const unread = journals
    .flatMap(({ unreadNotes }) => unreadNotes)
    .filter(({ date }) => !readable.has(date));
  // "?" stands for a date that is lost. Each of these is a note of its own.
  const count = (rows: typeof unread) =>
    new Set(rows.map(({ date }, index) => (date === "?" ? index : date))).size;
  const images = journals
    .flatMap((journal) => journal.images)
    .filter(({ isDeleted }) => !isDeleted);
  return {
    days: live.size,
    deleted: readable.size - live.size,
    images: new Set(images.map(({ id }) => id)).size,
    unread: count(unread.filter(({ reason }) => reason !== "OnlyInCloud")),
    onlyInCloud: count(unread.filter(({ reason }) => reason === "OnlyInCloud")),
    databases: new Set(journals.flatMap(({ unreadDatabases }) => unreadDatabases)).size,
  };
}

/** One of the old app's journals. Each account had its own. */
export interface JournalChoice {
  readonly id: string;
  /** From the device and the account. */
  readonly copies: ReadonlyArray<OldJournal>;
  readonly found: Found;
  /** Of the account that the user signed in to here. */
  readonly isSignedIn: boolean;
  readonly isChosen: boolean;
}

/** Written on this device without an account. */
export const WITHOUT_ACCOUNT = "local";

/**
 * Every journal with something in it. If there are several accounts, other people may
 * have used this browser, and their notes must not end up in this journal unasked.
 */
export function choicesOf({
  device,
  cloud,
  account,
  picked,
}: Choosing): ReadonlyArray<JournalChoice> {
  const journals = [...(device?.journals ?? []), ...(cloud ? [cloud] : [])];
  const present = [...new Set(journals.map(({ id }) => id))].flatMap((id) => {
    const copies = journals.filter((journal) => journal.id === id);
    const amounts = found(copies);
    return Object.values(amounts).some((amount) => amount > 0)
      ? [{ id, copies, found: amounts }]
      : [];
  });
  const accounts = new Set(present.map(({ id }) => id));
  if (account !== null) accounts.add(account);
  accounts.delete(WITHOUT_ACCOUNT);
  return present.map((journal) => {
    const isSignedIn = journal.id === account;
    const isTheirs = journal.id === WITHOUT_ACCOUNT || isSignedIn || accounts.size === 1;
    return { ...journal, isSignedIn, isChosen: picked[journal.id] ?? isTheirs };
  });
}

/** What an import would copy. */
export const chosenJournals = (state: Choosing): ReadonlyArray<OldJournal> =>
  choicesOf(state).flatMap(({ copies, isChosen }) => (isChosen ? copies : []));

function goalOf(state: Choosing): Goal {
  const { device, cloud } = state;
  if (!device || device.isLocked || choicesOf(state).some(({ isChosen }) => !isChosen)) return "Settled";
  if (cloud) return "Copied";
  return device.journals.every(({ id }) => id === WITHOUT_ACCOUNT) ? "DeviceCopied" : "Settled";
}

function choose(state: Choosing, event: ImportEvent): Next {
  switch (event._tag) {
    case "DeviceRead": {
      const { device } = event;
      if (!device) return [{ ...state, busy: null, problem: "DeviceNotRead" }];
      if (device.isLocked) return [{ ...state, busy: null, problem: "WrongLocalPassword" }];
      // The keys that are open now may open these too, so they have to be read again.
      const isLocked = state.cloud?.unreadNotes.some(({ reason }) => reason === "NoKey");
      return [
        { ...state, device, cloud: isLocked ? null : state.cloud, busy: null, problem: null },
      ];
    }
    case "SignedIn": {
      const { cloud } = event;
      return [{ ...state, cloud, account: cloud.id, busy: null, problem: null }];
    }
    case "SignInFailed":
      return [{ ...state, busy: null, problem: event.error._tag }];
    case "StepCrashed":
      return [{ ...state, busy: null, problem: "Crashed" }];
    case "UnlockAsked":
      if (state.busy) return [state];
      return [
        { ...state, busy: "Unlocking", problem: null },
        [{ _tag: "ReadDevice", key: "read", password: event.password }],
      ];
    case "SignInAsked":
      if (state.busy) return [state];
      return [
        { ...state, busy: "SigningIn", problem: null },
        [{ _tag: "ReadCloud", key: "read", signIn: event.signIn, device: state.device }],
      ];
    case "ImportAsked": {
      const journals = chosenJournals(state);
      if (state.busy || journals.length === 0) return [state];
      return [
        {
          _tag: "Importing",
          progress: { done: 0, total: 0 },
          leftOut: choicesOf(state).filter(({ isChosen }) => !isChosen),
          goal: goalOf(state),
        },
        // If the page closes before the end, the next start offers it again.
        [
          { _tag: "Remember", mark: "Begun" },
          { _tag: "Import", journals },
        ],
      ];
    }
    case "Declined":
      return [{ _tag: "Closed" }, [{ _tag: "Remember", mark: "Settled" }]];
    case "DeviceChosen":
      return [{ ...state, offer: null }];
    case "JournalToggled": {
      const choice = choicesOf(state).find(({ id }) => id === event.id);
      if (!choice) return [state];
      return [{ ...state, picked: { ...state.picked, [choice.id]: !choice.isChosen } }];
    }
    default:
      return [state];
  }
}

type Next = Step<ImportState, ImportCommand>;

const readDevice: ImportCommand = { _tag: "ReadDevice", key: "read", password: null };

const choosing = (device: OldDevice | null, more: Partial<Choosing> = {}): Choosing => ({
  _tag: "Choosing",
  device,
  cloud: null,
  account: null,
  picked: {},
  busy: null,
  problem: null,
  offer: null,
  ...more,
});

/** Says nothing if there is nothing to copy and no account that may have something. */
function offer(
  device: OldDevice | null,
  { traces: { hasSignedIn }, mark }: Extract<ImportState, { readonly _tag: "Reading" }>,
): ImportState {
  const state = choosing(device);
  if (hasSignedIn || device?.journals.some(({ id }) => id !== WITHOUT_ACCOUNT)) {
    return { ...state, offer: "Account" };
  }
  if (choicesOf(state).length > 0) return { ...state, offer: "Notes" };
  // An old account can be copied where the old app was never used, so without its traces.
  return mark === "Begun" ? { ...state, offer: "Account" } : { _tag: "Closed" };
}

/** Copies at once, unless there is something that only the user can know. */
function arrive({ device, cloud }: Extract<ImportEvent, { _tag: "Arrived" }>): Next {
  const state = choosing(device, { cloud, account: cloud.id });
  const choices = choicesOf(state);
  if (choices.length === 0) return [{ _tag: "Closed" }, [{ _tag: "Remember", mark: goalOf(state) }]];
  const isOthers = choices.some(({ id, isSignedIn }) => id !== WITHOUT_ACCOUNT && !isSignedIn);
  return device?.isLocked || isOthers ? [state] : choose(state, { _tag: "ImportAsked" });
}

/** Something is missing that another try may bring over. */
const isUnfinished = ({ problems }: Report): boolean =>
  problems.some(
    (problem) =>
      problem._tag === "NoteNotSaved" ||
      problem._tag === "ImageNotSaved" ||
      ("reason" in problem && problem.reason === "Unreachable"),
  );

/** Something was left where it is, and could be copied from there. */
const hasMore = ({ problems }: Report): boolean =>
  problems.some(
    (problem) =>
      problem._tag === "DatabaseNotRead" ||
      ("reason" in problem && problem.reason === "OnlyInCloud"),
  );

export const machine = (mark: Mark): Machine<ImportState, ImportEvent, ImportCommand> => ({
  initial: [mark === null || mark === "Begun" ? { _tag: "Unasked", mark } : { _tag: "Closed" }],
  transition,
});

function transition(state: ImportState, event: ImportEvent): Next {
  if (event._tag === "Arrived") return state._tag === "Importing" ? [state] : arrive(event);
  switch (state._tag) {
    case "Unasked":
      if (event._tag === "Drawn") return [{ ...state, _tag: "Searching" }, [{ _tag: "FindTraces" }]];
      return event._tag === "Opened" ? [{ _tag: "Looking" }, [readDevice]] : [state];
    case "Searching":
      if (event._tag === "Opened") return [{ _tag: "Looking" }, [readDevice]];
      if (event._tag === "StepCrashed") return [{ _tag: "Closed" }];
      if (event._tag !== "TracesFound") return [state];
      if (!event.traces && state.mark !== "Begun") return [{ _tag: "Closed" }];
      return [
        { _tag: "Reading", traces: event.traces ?? { hasSignedIn: false }, mark: state.mark },
        [readDevice],
      ];
    case "Reading":
      // The device is being read already.
      if (event._tag === "Opened") return [{ _tag: "Looking" }];
      if (event._tag === "StepCrashed") return [{ _tag: "Closed" }];
      return [event._tag === "DeviceRead" ? offer(event.device, state) : state];
    case "Closed":
      return event._tag === "Opened" ? [{ _tag: "Looking" }, [readDevice]] : [state];
    case "Looking":
      if (event._tag === "Closed") return [{ _tag: "Closed" }];
      if (event._tag === "StepCrashed") return [choosing(null, { problem: "Crashed" })];
      return [event._tag === "DeviceRead" ? choosing(event.device) : state];
    case "Choosing":
      return event._tag === "Closed" ? [{ _tag: "Closed" }] : choose(state, event);
    case "Importing":
      if (event._tag === "Progressed") return [{ ...state, progress: event.progress }];
      if (event._tag === "Imported") {
        const { report } = event;
        const { leftOut, goal } = state;
        if (isUnfinished(report)) return [{ _tag: "Finished", report, leftOut, isAll: false }];
        const mark = hasMore(report) ? "Settled" : goal;
        return [
          { _tag: "Finished", report, leftOut, isAll: mark !== "Settled" },
          [{ _tag: "Remember", mark }],
        ];
      }
      return [event._tag === "StepCrashed" ? { _tag: "Crashed" } : state];
    case "Finished":
    case "Crashed":
      return [event._tag === "Closed" ? { _tag: "Closed" } : state];
  }
}
