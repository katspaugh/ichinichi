import type { RemoteError } from "@ichinichi/contracts";
import { isBlank } from "@ichinichi/core";
import type {
  OldDevice,
  OldJournal,
  Progress,
  Report,
  WrongSignIn,
} from "@ichinichi/legacy-import";
import type { Machine } from "@ichinichi/machine";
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
  readonly busy: "Unlocking" | "SigningIn" | null;
  readonly problem:
    | "WrongLocalPassword"
    | WrongSignIn["_tag"]
    | RemoteError["_tag"]
    | "Crashed"
    | null;
}

export type ImportState =
  | { readonly _tag: "Closed" }
  | { readonly _tag: "Looking" }
  | Choosing
  /** Cannot be closed, so that nobody thinks it has stopped. */
  | { readonly _tag: "Importing"; readonly progress: Progress }
  | { readonly _tag: "Finished"; readonly report: Report }
  | { readonly _tag: "Crashed" };

export type ImportEvent =
  | { readonly _tag: "Opened" }
  | { readonly _tag: "Closed" }
  | { readonly _tag: "DeviceRead"; readonly device: OldDevice | null }
  | { readonly _tag: "UnlockAsked"; readonly password: Redacted.Redacted<string> }
  | { readonly _tag: "SignInAsked"; readonly signIn: SignIn }
  | { readonly _tag: "SignedIn"; readonly cloud: OldJournal }
  | { readonly _tag: "SignInFailed"; readonly error: WrongSignIn | RemoteError }
  | { readonly _tag: "ImportAsked" }
  | { readonly _tag: "Progressed"; readonly progress: Progress }
  | { readonly _tag: "Imported"; readonly report: Report }
  | { readonly _tag: "StepCrashed" };

export type ImportCommand =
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

export const journalsOf = ({ device, cloud }: Choosing): ReadonlyArray<OldJournal> => [
  ...(device?.journals ?? []),
  ...(cloud ? [cloud] : []),
];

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

export function found(state: Choosing): Found {
  const journals = journalsOf(state);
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

/** Whether an import would do or report anything. */
export const hasSomething = (state: Choosing) =>
  Object.values(found(state)).some((amount) => amount > 0);

function choose(state: Choosing, event: ImportEvent): readonly [ImportState, ImportCommand[]?] {
  switch (event._tag) {
    case "DeviceRead": {
      const device = event.device ?? state.device;
      if (device?.isLocked) return [{ ...state, busy: null, problem: "WrongLocalPassword" }];
      // The keys that are open now may open these too, so they have to be read again.
      const isLocked = state.cloud?.unreadNotes.some(({ reason }) => reason === "NoKey");
      return [
        { ...state, device, cloud: isLocked ? null : state.cloud, busy: null, problem: null },
      ];
    }
    case "SignedIn":
      return [{ ...state, cloud: event.cloud, busy: null, problem: null }];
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
    case "ImportAsked":
      if (state.busy || !hasSomething(state)) return [state];
      return [
        { _tag: "Importing", progress: { done: 0, total: 0 } },
        [{ _tag: "Import", journals: journalsOf(state) }],
      ];
    default:
      return [state];
  }
}

export const machine: Machine<ImportState, ImportEvent, ImportCommand> = {
  initial: [{ _tag: "Closed" }],
  transition: (state, event) => {
    if (event._tag === "Closed") return [state._tag === "Importing" ? state : { _tag: "Closed" }];
    switch (state._tag) {
      case "Closed":
        if (event._tag !== "Opened") return [state];
        return [{ _tag: "Looking" }, [{ _tag: "ReadDevice", key: "read", password: null }]];
      case "Looking":
        if (event._tag !== "DeviceRead" && event._tag !== "StepCrashed") return [state];
        return [
          {
            _tag: "Choosing",
            device: event._tag === "DeviceRead" ? event.device : null,
            cloud: null,
            busy: null,
            problem: event._tag === "StepCrashed" ? "Crashed" : null,
          },
        ];
      case "Choosing":
        return choose(state, event);
      case "Importing":
        if (event._tag === "Progressed") return [{ ...state, progress: event.progress }];
        if (event._tag === "Imported") return [{ _tag: "Finished", report: event.report }];
        return [event._tag === "StepCrashed" ? { _tag: "Crashed" } : state];
      case "Finished":
      case "Crashed":
        return [state];
    }
  },
};
