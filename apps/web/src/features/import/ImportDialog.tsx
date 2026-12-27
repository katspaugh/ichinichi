import { Redacted } from "effect";
import type { FormEvent } from "react";
import { useVisit } from "../../platform/hooks";
import { useActor, useService } from "../../platform/runtime";
import { Button } from "../../ui/Button";
import { CHANGEOVER } from "../../ui/changeover";
import { dayName } from "../../ui/dates";
import { Dialog } from "../../ui/Dialog";
import type { UseSignIn } from "../account";
import { Preferences } from "../preferences";
import styles from "./Import.module.css";
import {
  chosenJournals,
  choicesOf,
  found,
  WITHOUT_ACCOUNT,
  type Choosing,
  type ImportEvent,
  type ImportState,
} from "./machine";
import { describe, journalName, obstacles, outcome, summary, textOf } from "./texts";
import { Importer } from "./service";

type Send = (event: ImportEvent) => void;

const problems: Record<NonNullable<Choosing["problem"]>, string> = {
  WrongLocalPassword: "This password does not open the notes on this device.",
  DeviceNotRead: "The notes on this device could not be read just now. Try again.",
  WrongSignIn: "The email or the password is wrong.",
  Offline: "The previous server does not answer. Check your connection and try again.",
  Unauthorized: "The previous server refused this account.",
  Rejected: "The previous server could not answer this request.",
  Crashed: "Something went wrong in the app. Your earlier notes have not changed.",
};

/** The fields are read once and never kept in React's state. */
function PasswordForm({
  title,
  text,
  action,
  isBusy,
  hasEmail,
  onSubmit,
}: {
  readonly title: string;
  readonly text: string;
  readonly action: string;
  readonly isBusy: boolean;
  readonly hasEmail?: boolean;
  readonly onSubmit: (email: string, password: Redacted.Redacted<string>) => void;
}) {
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    onSubmit(
      String(fields.get("email") ?? "").trim(),
      Redacted.make(String(fields.get("password"))),
    );
  };
  return (
    <form className={styles.form} onSubmit={submit} aria-label={title}>
      <h3 className={styles.formTitle}>{title}</h3>
      <p className={styles.formText}>{text}</p>
      {hasEmail && (
        <label className={styles.field}>
          Email
          <input name="email" type="email" autoComplete="username" required />
        </label>
      )}
      <label className={styles.field}>
        Password
        <input name="password" type="password" autoComplete="current-password" required />
      </label>
      <Button type="submit" variant="primary" disabled={isBusy}>
        {isBusy ? "One moment…" : action}
      </Button>
    </form>
  );
}

/** Leads somebody who had an account to the sign-in, which brings the notes. */
function SignInFirst({
  hasNotes,
  send,
  onSignIn,
}: {
  /** On this device. */
  readonly hasNotes: boolean;
  readonly send: Send;
  readonly onSignIn: () => void;
}) {
  return (
    <>
      <p className={styles.text}>
        Ichinichi has been rebuilt. Sign in with the email and password you already use, and your
        notes come along. The earlier copies stay as they are.
      </p>
      <div className={styles.actions}>
        <Button onClick={() => send({ _tag: "Declined" })}>Not now</Button>
        {hasNotes && (
          <Button onClick={() => send({ _tag: "DeviceChosen" })}>Copy without signing in</Button>
        )}
        <Button
          variant="primary"
          onClick={() => {
            // Not an answer yet: without a sign-in, the next start asks again.
            send({ _tag: "Closed" });
            onSignIn();
          }}
        >
          Sign in
        </Button>
      </div>
    </>
  );
}

/** Why the app offers this by itself. */
function Opening({
  hasNotes,
  hasCloud,
}: {
  readonly hasNotes: boolean;
  readonly hasCloud: boolean;
}) {
  if (hasNotes) {
    return (
      <p className={styles.text}>
        Ichinichi has been rebuilt. It does not show the notes that you wrote in this browser before{" "}
        {CHANGEOVER} until you copy them.
      </p>
    );
  }
  return (
    <p className={styles.text}>
      Ichinichi has been rebuilt. An account from before {CHANGEOVER} was used in this browser.{" "}
      {hasCloud
        ? "To bring its notes over, sign in to it here."
        : "This version cannot reach the previous server, so it cannot copy notes that are only there."}
    </p>
  );
}

function Choices({
  state,
  hasCloud,
  send,
}: {
  readonly state: Choosing;
  readonly hasCloud: boolean;
  readonly send: Send;
}) {
  const { device, cloud, account, busy, problem, offer } = state;
  const choices = choicesOf(state);
  const isEmpty = choices.length === 0;
  const amounts = found(choices.flatMap(({ copies }) => copies));
  /** The opening has said that there is only an account. */
  const isExpected = offer === "Account" && isEmpty && !cloud;
  /** There is nothing to copy now, and no way to sign in. */
  const isStuck = offer === "Account" && isEmpty && !hasCloud;
  const places = [device && "on this device", cloud && "in your earlier account"].filter(Boolean);
  return (
    <>
      {offer && (!isEmpty || isExpected) && <Opening hasNotes={!isEmpty} hasCloud={hasCloud} />}
      {!device && problem !== "Crashed" && (
        <p className={styles.text}>
          This browser does not show what was stored on this device before {CHANGEOVER}. Nothing there
          was changed.
        </p>
      )}
      {isEmpty && !isExpected && (device || cloud) && (
        <p className={styles.text}>
          There are no notes from before {CHANGEOVER} here. They can only be found in the browser and
          at the web address where they were written. This is {location.host}.
        </p>
      )}
      {!isEmpty && (
        <p className={styles.text}>
          Found {places.join(" and ")}: {summary(amounts)}.
        </p>
      )}
      {obstacles(amounts).map((line) => (
        <p key={line} className={styles.text}>
          {line}
        </p>
      ))}
      {!isEmpty && (
        <p className={styles.text}>
          Notes are copied. The earlier ones stay as they are.
        </p>
      )}
      {/* One journal is enough to ask, if it may be somebody else's. */}
      {choices.some(({ id }) => id !== account && id !== WITHOUT_ACCOUNT) && (
        <fieldset className={styles.form}>
          <legend className={styles.formTitle}>Whose notes?</legend>
          <p className={styles.formText}>
            An account was used in this browser. Copy only your own notes: they all go into the
            journal that is open now.
          </p>
          {choices.map((choice) => (
            <label key={choice.id} className={styles.choice}>
              <input
                type="checkbox"
                checked={choice.isChosen}
                onChange={() => send({ _tag: "JournalToggled", id: choice.id })}
              />
              {journalName(choice)}: {summary(choice.found)}
            </label>
          ))}
        </fieldset>
      )}
      {problem && (
        <p className={styles.problem} role="alert">
          {problems[problem]}
        </p>
      )}
      {device?.isLocked && (
        <PasswordForm
          title="Some notes on this device are locked"
          text={`Enter the password that you used on this device before ${CHANGEOVER}. Without it, these notes are listed but not brought over.`}
          action="Unlock"
          isBusy={busy === "Unlocking"}
          onSubmit={(_, password) => send({ _tag: "UnlockAsked", password })}
        />
      )}
      {hasCloud && !cloud && (
        <PasswordForm
          title={`Did you have an account before ${CHANGEOVER}?`}
          text={
            isEmpty
              ? "Use the email and the password from then. Nothing in that account is changed."
              : "Sign in to copy what is in that account too. It may differ from this device."
          }
          action="Sign in"
          hasEmail
          isBusy={busy === "SigningIn"}
          onSubmit={(email, password) => send({ _tag: "SignInAsked", signIn: { email, password } })}
        />
      )}
      {offer && (
        <p className={styles.text}>
          {isStuck
            ? "“Copy earlier notes” stays in the settings, for notes on this device."
            : "You can also do this later: “Copy earlier notes” stays in the settings."}
        </p>
      )}
      <div className={styles.actions}>
        <Button onClick={() => send({ _tag: "Declined" })}>{isStuck ? "OK" : "Not now"}</Button>
        {!isEmpty && (
          <Button
            variant="primary"
            disabled={busy !== null || chosenJournals(state).length === 0}
            onClick={() => send({ _tag: "ImportAsked" })}
          >
            Copy notes
          </Button>
        )}
      </div>
    </>
  );
}

function Result({
  state: { report, leftOut, isAll },
  send,
}: {
  readonly state: Extract<ImportState, { readonly _tag: "Finished" }>;
  readonly send: Send;
}) {
  const { keptBoth, problems: left } = report;
  const amount = keptBoth.length + left.length;
  return (
    <>
      <p className={styles.text}>{outcome(report).join(" ")}</p>
      {leftOut.length > 0 && (
        <p className={styles.text}>
          Not copied, because not chosen:{" "}
          {leftOut.map((one) => `${journalName(one)} (${summary(one.found)})`).join("; ")}.
        </p>
      )}
      {amount > 0 && (
        <>
          <h3 className={styles.formTitle}>Worth a look: {amount}</h3>
          <ul className={styles.list} aria-label="Worth a look">
            {keptBoth.map((day) => (
              <li key={day}>
                {dayName(day)}: there were two different texts for this day. Both are kept.
              </li>
            ))}
            {left.map((problem, index) => (
              <li key={index}>
                {describe(problem)}
                {problem._tag === "UnusedText" && (
                  <details>
                    <summary>Show its text</summary>
                    <pre className={styles.leftOut}>{textOf(problem.blocks)}</pre>
                  </details>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      <p className={styles.text}>
        The earlier notes are still where they were, and nothing there was changed.
        {!isAll && " You can copy again at any time: nothing is added twice."}
      </p>
      <div className={styles.actions}>
        <Button variant="primary" onClick={() => send({ _tag: "Closed" })}>
          Done
        </Button>
      </div>
    </>
  );
}

type Hidden = Extract<
  ImportState,
  { readonly _tag: "Unasked" | "Searching" | "Reading" | "Closed" }
>;
type Visible = Exclude<ImportState, Hidden>;

const isVisible = (state: ImportState): state is Visible =>
  !["Unasked", "Searching", "Reading", "Closed"].includes(state._tag);

function Content({
  state,
  hasCloud,
  send,
  onSignIn,
}: {
  readonly state: Visible;
  readonly hasCloud: boolean;
  readonly send: Send;
  readonly onSignIn: (() => void) | null;
}) {
  switch (state._tag) {
    case "Looking":
      return <p className={styles.text}>Looking for notes on this device…</p>;
    case "Choosing":
      if (onSignIn) {
        const hasNotes = choicesOf(state).length > 0;
        return <SignInFirst hasNotes={hasNotes} send={send} onSignIn={onSignIn} />;
      }
      return <Choices state={state} hasCloud={hasCloud} send={send} />;
    case "Importing": {
      const { done, total } = state.progress;
      return (
        <>
          <p className={styles.text}>
            Copying and checking. Keep this page open. If it closes, start again: nothing is added
            twice.
          </p>
          <progress
            className={styles.progress}
            aria-label="Notes copied"
            max={total || 1}
            value={done}
          />
        </>
      );
    }
    case "Finished":
      return <Result state={state} send={send} />;
    case "Crashed":
      return (
        <p className={styles.problem} role="alert">
          The copy stopped because something went wrong in the app. The earlier notes are as they were.
          You can start again: nothing is added twice.
        </p>
      );
  }
}

export function ImportDialog({ useSignIn }: { readonly useSignIn: UseSignIn }) {
  const { actor, hasCloud } = useService(Importer);
  const [state, send] = useActor(actor);
  const signIn = useSignIn();
  useVisit(
    () => send({ _tag: "Drawn" }),
    () => undefined,
  );
  if (!isVisible(state)) return null;
  const isLed = hasCloud && state._tag === "Choosing" && state.offer === "Account";
  const onSignIn = isLed ? signIn : null;
  const title = onSignIn ? "Welcome back" : "Copy your earlier notes";
  return (
    <Dialog
      label={title}
      onClose={() => send({ _tag: "Closed" })}
      fillsPhone
      canWait={state._tag === "Choosing" && state.offer !== null}
    >
      <h2 className={styles.title}>{title}</h2>
      <Content state={state} hasCloud={hasCloud} send={send} onSignIn={onSignIn} />
    </Dialog>
  );
}

/** Finds out whether there is anything to offer. */
function Look() {
  const [, send] = useActor(useService(Importer).entry);
  useVisit(
    () => send({ _tag: "Visited" }),
    () => undefined,
  );
  return null;
}

/** In the settings, which close, because Escape would close both. */
export function ImportSettings() {
  const { actor, entry } = useService(Importer);
  const [, send] = useActor(actor);
  const [{ _tag }] = useActor(entry);
  const [{ isPanelOpen }, prefer] = useActor(useService(Preferences));
  // The settings are part of the page also while they are closed.
  if (_tag === "Unsure" && isPanelOpen) return <Look />;
  if (_tag !== "Shown") return null;
  return (
    <div className={styles.settings}>
      <p className={styles.settingsLabel}>Earlier notes</p>
      <Button
        className={styles.settingsButton}
        onClick={() => {
          prefer({ _tag: "PanelClosed" });
          send({ _tag: "Opened" });
        }}
      >
        Copy earlier notes
      </Button>
    </div>
  );
}
