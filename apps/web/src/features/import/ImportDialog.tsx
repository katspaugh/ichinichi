import type { Report } from "@ichinichi/legacy-import";
import { Redacted } from "effect";
import type { FormEvent } from "react";
import { useActor, useService } from "../../platform/runtime";
import { Button } from "../../ui/Button";
import { dayName } from "../../ui/dates";
import { Dialog } from "../../ui/Dialog";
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
import { describe, obstacles, outcome, summary, textOf } from "./texts";
import { Importer } from "./service";

type Send = (event: ImportEvent) => void;

const problems: Record<NonNullable<Choosing["problem"]>, string> = {
  WrongLocalPassword: "This password does not open the notes on this device.",
  WrongSignIn: "The email or the password is wrong.",
  Offline: "The old server does not answer. Check your connection and try again.",
  Unauthorized: "The old server refused this account.",
  Rejected: "The old server could not answer this request.",
  Crashed: "Something went wrong in the app. Nothing in the old app has changed.",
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

function Choices({
  state,
  hasCloud,
  send,
}: {
  readonly state: Choosing;
  readonly hasCloud: boolean;
  readonly send: Send;
}) {
  const { device, cloud, busy, problem } = state;
  const choices = choicesOf(state);
  const isEmpty = choices.length === 0;
  const amounts = found(choices.flatMap(({ copies }) => copies));
  const nameOfJournal = (id: string) => {
    if (id === WITHOUT_ACCOUNT) return "Written without an account";
    if (id === cloud?.id) return "The account you signed in to";
    // An id is all that the old app kept of an account, and sometimes only a number.
    return id.startsWith("account ") ? `Old ${id}` : `Old account ${id.slice(0, 8)}`;
  };
  const places = [device && "on this device", cloud && "in your old account"].filter(Boolean);
  return (
    <>
      {!device && problem !== "Crashed" && (
        <p className={styles.text}>
          This browser does not show what the old app stored on this device. The old app still has
          it.
        </p>
      )}
      {isEmpty && (device || cloud) && (
        <p className={styles.text}>
          There are no notes of the old app here. They can only be found in the browser and at the
          web address where they were written. This is {location.host}.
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
          Notes are copied into this app. The old ones stay as they are.
        </p>
      )}
      {choices.length > 1 && (
        <fieldset className={styles.form}>
          <legend className={styles.formTitle}>Whose notes?</legend>
          <p className={styles.formText}>
            The old app kept more than one journal in this browser. Copy only your own: they all go
            into the journal that is open now.
          </p>
          {choices.map(({ id, found: its, isChosen }) => (
            <label key={id} className={styles.choice}>
              <input
                type="checkbox"
                checked={isChosen}
                onChange={() => send({ _tag: "JournalToggled", id })}
              />
              {nameOfJournal(id)}: {summary(its)}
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
          text="Enter the password that the old app asked for on this device. Without it, these notes are listed but not brought over."
          action="Unlock"
          isBusy={busy === "Unlocking"}
          onSubmit={(_, password) => send({ _tag: "UnlockAsked", password })}
        />
      )}
      {hasCloud && !cloud && (
        <PasswordForm
          title="Did you sign in to the old app?"
          text="Sign in to copy what is in your old account too. It may differ from this device."
          action="Sign in"
          hasEmail
          isBusy={busy === "SigningIn"}
          onSubmit={(email, password) => send({ _tag: "SignInAsked", signIn: { email, password } })}
        />
      )}
      <div className={styles.actions}>
        <Button onClick={() => send({ _tag: "Closed" })}>Not now</Button>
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

function Result({ report, send }: { readonly report: Report; readonly send: Send }) {
  const { keptBoth, problems: left } = report;
  const amount = keptBoth.length + left.length;
  return (
    <>
      <p className={styles.text}>{outcome(report).join(" ")}</p>
      {amount > 0 && (
        <>
          <h3 className={styles.formTitle}>Worth a look: {amount}</h3>
          <ul className={styles.list} aria-label="Worth a look">
            {keptBoth.map((day) => (
              <li key={day}>
                {dayName(day)}: the old app had two different texts for this day. Both are kept.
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
        The old notes are still in the old app, and nothing there was changed. You can copy again at
        any time: nothing is added twice.
      </p>
      <div className={styles.actions}>
        <Button variant="primary" onClick={() => send({ _tag: "Closed" })}>
          Done
        </Button>
      </div>
    </>
  );
}

function Content({
  state,
  hasCloud,
  send,
}: {
  readonly state: Exclude<ImportState, { readonly _tag: "Closed" }>;
  readonly hasCloud: boolean;
  readonly send: Send;
}) {
  switch (state._tag) {
    case "Looking":
      return <p className={styles.text}>Looking for notes on this device…</p>;
    case "Choosing":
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
      return <Result report={state.report} send={send} />;
    case "Crashed":
      return (
        <p className={styles.problem} role="alert">
          The copy stopped because something went wrong in the app. The old notes are as they were.
          You can start again: nothing is added twice.
        </p>
      );
  }
}

export function ImportDialog() {
  const { actor, hasCloud } = useService(Importer);
  const [state, send] = useActor(actor);
  if (state._tag === "Closed") return null;
  const title = "Copy your old notes";
  return (
    <Dialog
      label={title}
      onClose={state._tag === "Importing" ? undefined : () => send({ _tag: "Closed" })}
      fillsPhone
    >
      <h2 className={styles.title}>{title}</h2>
      <Content state={state} hasCloud={hasCloud} send={send} />
    </Dialog>
  );
}

/** In the settings, which close, because Escape would close both. */
export function ImportSettings() {
  const [, send] = useActor(useService(Importer).actor);
  const [, prefer] = useActor(useService(Preferences));
  return (
    <div className={styles.settings}>
      <p className={styles.settingsLabel}>Old app</p>
      <Button
        className={styles.settingsButton}
        onClick={() => {
          prefer({ _tag: "PanelClosed" });
          send({ _tag: "Opened" });
        }}
      >
        Copy notes from the old app
      </Button>
    </div>
  );
}
