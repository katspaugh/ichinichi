import { RESET_WARNING } from "@ichinichi/contracts";
import { Redacted } from "effect";
import type { ReactNode } from "react";
import { OpenDialog } from "../../platform/dialogs";
import { useActor, useService } from "../../platform/runtime";
import { CHANGEOVER } from "../../ui/changeover";
import { Dialog } from "../../ui/Dialog";
import styles from "./AccountDialog.module.css";
import { Accounts } from "./accounts";
import type { AccountError } from "./errors";
import { describe } from "./indicator";
import type { AccountEvent, AccountState, Scene } from "./machine";
import { Action, EmailForManagers, Field, Form, Heading, Link, Note, Problem } from "./parts";

type Send = (event: AccountEvent) => void;
type SceneOf<Tag> = Extract<Scene, { _tag: Tag }>;
type Props<Tag> = { readonly scene: SceneOf<Tag>; readonly send: Send };
type WithOld<Tag> = Props<Tag> & { readonly hasOldAccounts: boolean };

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

/** For people of the old app, who know it only as Ichinichi. */
function OldAccounts({ scene, send }: Props<"SignedOut">) {
  const { mode, isBusy, error } = scene;
  if (mode === "SignUp") {
    return (
      <Note>
        Used Ichinichi before {CHANGEOVER}?{" "}
        <Link disabled={isBusy} onClick={() => send({ _tag: "ModeChosen", mode: "SignIn" })}>
          Sign in
        </Link>{" "}
        with the same email and password instead, and your notes come along.
      </Note>
    );
  }
  if (error?._tag !== "WrongCredentials") {
    return (
      <Note>
        Used Ichinichi before {CHANGEOVER}? Sign in with the same email and password, and your notes
        come along.
      </Note>
    );
  }
  // Not an error yet: this is where everybody comes who signs in as before.
  return (
    <div className={styles.question}>
      <p role="alert">
        No account here has this email and password yet. Did you use them before {CHANGEOVER}?
      </p>
      <Action
        disabled={isBusy}
        onClick={() => {
          const form = document.getElementById("account-password")?.closest("form");
          if (!form?.reportValidity()) return;
          const fields = new FormData(form);
          send({
            _tag: "OldAccountNamed",
            email: String(fields.get("email")).trim(),
            password: Redacted.make(String(fields.get("password"))),
          });
        }}
      >
        Yes, bring my notes
      </Action>
      <p className={styles.small}>
        This sends the password to the previous server, as signing in did until then.
      </p>
    </div>
  );
}

function SignIn({ scene, send, hasOldAccounts }: WithOld<"SignedOut">) {
  const { mode, email, isBusy, error } = scene;
  const isSignIn = mode === "SignIn";
  const asksForOld = hasOldAccounts && isSignIn && error?._tag === "WrongCredentials";
  return (
    <>
      <Heading title={isSignIn ? "Sign in to Ichinichi" : "Create an account"}>
        Your notes are encrypted on this device. The server never sees them, nor your password.
      </Heading>
      <Form
        action={isSignIn ? "Sign in" : "Create account"}
        isBusy={isBusy}
        error={asksForOld ? null : error}
        onSubmit={(read) =>
          send({
            _tag: "Submitted",
            email: read("email").trim(),
            password: Redacted.make(read("password")),
          })
        }
      >
        <Field
          label="Email"
          name="email"
          type="email"
          autoComplete="email"
          defaultValue={email}
          readOnly={isBusy}
        />
        <Field
          key={mode}
          label="Password"
          name="password"
          type="password"
          autoComplete={isSignIn ? "current-password" : "new-password"}
          readOnly={isBusy}
        />
        {!isSignIn && (
          <Note>At least 12 characters. A few unrelated words work well.</Note>
        )}
      </Form>
      {hasOldAccounts && <OldAccounts scene={scene} send={send} />}
      {isSignIn && <Forgotten send={send} isBusy={isBusy} />}
      <Note>
        {isSignIn ? "Don't have an account? " : "Already have an account? "}
        <Link
          disabled={isBusy}
          onClick={() => send({ _tag: "ModeChosen", mode: isSignIn ? "SignUp" : "SignIn" })}
        >
          {isSignIn ? "Sign up" : "Sign in"}
        </Link>
      </Note>
    </>
  );
}

/** Asks for a reset link, for the address in the form beside it. */
function Forgotten({ send, isBusy, email }: {
  readonly send: Send;
  readonly isBusy: boolean;
  readonly email?: string;
}) {
  return (
    <Note>
      <Link
        disabled={isBusy}
        onClick={() => {
          if (email) return send({ _tag: "ResetAsked", email });
          const input = document.getElementById("account-email");
          if (input instanceof HTMLInputElement && input.reportValidity()) {
            send({ _tag: "ResetAsked", email: input.value.trim() });
          }
        }}
      >
        Forgot password?
      </Link>
    </Note>
  );
}

function EmailSent({ scene, send, hasOldAccounts }: WithOld<"EmailSent">) {
  const isReset = scene.purpose === "Reset";
  return (
    <>
      <Heading title="Check your email">
        {isReset
          ? `If ${scene.email} has an account, a reset link is on its way.`
          : `Open the link we sent to ${scene.email}. Then sign in here.`}
      </Heading>
      {isReset && <p className={styles.warning}>{RESET_WARNING}</p>}
      <Action onClick={() => send({ _tag: "ModeChosen", mode: "SignIn" })}>Back to sign in</Action>
      {isReset && hasOldAccounts && (
        <Note>
          No link comes for an account from before {CHANGEOVER} that you have not used since.{" "}
          <Link onClick={() => send({ _tag: "ModeChosen", mode: "SignUp" })}>
            Create a new account
          </Link>{" "}
          instead. Notes that are still on this device can be copied in the settings.
        </Note>
      )}
    </>
  );
}

function PasswordNeeded({ scene, send }: Props<"PasswordNeeded">) {
  const { account, isBusy, error } = scene;
  return (
    <>
      <Heading title="Enter your password">
        It opens your notes on this device. You are signing in as {account.email}.
      </Heading>
      <Form
        action="Continue"
        isBusy={isBusy}
        error={error}
        onSubmit={(read) =>
          send({
            _tag: "Submitted",
            email: account.email,
            password: Redacted.make(read("password")),
          })
        }
      >
        <EmailForManagers email={account.email} />
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete="current-password"
          readOnly={isBusy}
        />
      </Form>
      <Forgotten send={send} isBusy={isBusy} email={account.email} />
    </>
  );
}

/** For a new password. `asksCurrent` is false for somebody who has none here, or forgot it. */
function PasswordForm({ email, action = "Save password", asksCurrent, isBusy, error, send }: {
  readonly email: string;
  readonly action?: string;
  readonly asksCurrent: boolean;
  readonly isBusy: boolean;
  readonly error: AccountError | null;
  readonly send: Send;
}) {
  return (
    <Form
      action={action}
      isBusy={isBusy}
      error={error}
      onSubmit={(read) =>
        send({
          _tag: "PasswordChosen",
          current: asksCurrent ? Redacted.make(read("current")) : null,
          password: Redacted.make(read("password")),
          again: Redacted.make(read("again")),
        })
      }
    >
      <EmailForManagers email={email} />
      {asksCurrent && (
        <Field
          label="Current password"
          name="current"
          type="password"
          autoComplete="current-password"
          readOnly={isBusy}
        />
      )}
      <Field
        label="New password"
        name="password"
        type="password"
        autoComplete="new-password"
        readOnly={isBusy}
      />
      <Field
        label="Confirm password"
        name="again"
        type="password"
        autoComplete="new-password"
        readOnly={isBusy}
      />
    </Form>
  );
}

/** Somebody with an account of the old app, whose notes are read already. */
function Returning({ scene, send }: Props<"Returning">) {
  const { email, isBusy, error } = scene;
  return (
    <>
      <Heading title="Welcome back">
        Your notes are found. From now on they are encrypted so that only you can read them. For
        that, choose a new password: the previous server has seen the old one. Then your notes come
        along by themselves.
      </Heading>
      <PasswordForm
        email={email}
        action="Continue"
        asksCurrent={false}
        isBusy={isBusy}
        error={error}
        send={send}
      />
      <Note>
        At least 12 characters. A few unrelated words work well. The earlier copies of your notes
        stay as they are.
      </Note>
    </>
  );
}

function NewPassword({ scene, send }: Props<"NewPassword">) {
  const { account, isBusy, error } = scene;
  return (
    <>
      <Heading title="Set new password">For the account {account.email}.</Heading>
      <p className={styles.warning}>{RESET_WARNING}</p>
      <PasswordForm
        email={account.email}
        asksCurrent={false}
        isBusy={isBusy}
        error={error}
        send={send}
      />
    </>
  );
}

function Locked({ scene, send }: Props<"Locked">) {
  const { account, isTooNew, isGivingUp, isBusy, error } = scene;
  if (isGivingUp) {
    return (
      <>
        <Heading title="Start with a new journal?">
          The synced notes of {account.email} stay on the server, but nobody can read them without
          the recovery key or a device that still has them. The notes on this device are kept.
        </Heading>
        <Problem error={error} />
        <div className={styles.choices}>
          <Action isBusy={isBusy} onClick={() => send({ _tag: "GivingUp", isGivingUp: false })}>
            Go back
          </Action>
          <Link onClick={() => send({ _tag: "NewJournalChosen" })}>Start a new journal</Link>
        </div>
      </>
    );
  }
  return (
    <>
      <Heading title="Unlock your notes">
        {isTooNew
          ? `A newer version of the app has locked the notes of ${account.email}, so your password does not open them in this one. Reload the page to update it, or use your recovery key.`
          : `Your new password does not open the notes of ${account.email} yet. Your recovery key does. If you have a device that still shows them, you can also change the password there.`}
      </Heading>
      <Form
        action="Unlock"
        isBusy={isBusy}
        error={error}
        onSubmit={(read) => send({ _tag: "KeyTyped", typed: read("key") })}
      >
        <KeyField isBusy={isBusy} />
      </Form>
      {!isTooNew && (
        <>
          <details className={styles.note}>
            <summary>I remember my earlier password</summary>
            <Form
              action="Unlock with it"
              isBusy={isBusy}
              error={null}
              onSubmit={(read) =>
                send({ _tag: "OldPasswordTyped", password: Redacted.make(read("earlier")) })
              }
            >
              <Field
                label="Earlier password"
                name="earlier"
                type="password"
                autoComplete="off"
                readOnly={isBusy}
              />
            </Form>
          </details>
          <Note>
            <Link disabled={isBusy} onClick={() => send({ _tag: "GivingUp", isGivingUp: true })}>
              I have neither
            </Link>
          </Note>
        </>
      )}
    </>
  );
}

const KeyField = ({ isBusy = false }: { readonly isBusy?: boolean }) => (
  <Field
    label="Recovery key"
    name="key"
    className={`${styles.input} ${styles.code}`}
    autoComplete="off"
    autoCapitalize="characters"
    autoCorrect="off"
    spellCheck={false}
    readOnly={isBusy}
  />
);

function ShowKey({ scene, send }: Props<"ShowKey">) {
  return (
    <>
      <Heading title="Save your recovery key">
        Write it down, or keep it in a password manager. It is shown only now, and you will type it
        back next.
      </Heading>
      <p className={styles.key} data-testid="recovery-key">
        {Redacted.value(scene.draft.recovery)}
      </p>
      <p className={styles.warning}>{RESET_WARNING}</p>
      <Action onClick={() => send({ _tag: "KeySaved" })}>I have saved it</Action>
    </>
  );
}

function TypeKey({ scene, send }: Props<"TypeKey">) {
  return (
    <>
      <Heading title="Type your recovery key">
        All of it, from where you saved it. Then your notes on this device sync with{" "}
        {scene.account.email}.
      </Heading>
      <Form
        action="Turn on sync"
        error={scene.error}
        onSubmit={(read) => send({ _tag: "KeyTyped", typed: read("key") })}
      >
        <KeyField />
      </Form>
      <Note>
        <Link onClick={() => send({ _tag: "KeyAskedAgain" })}>Show it again</Link>
      </Note>
    </>
  );
}

function Asking({ scene, send }: Props<"Asking">) {
  const { account, relation } = scene;
  if (relation._tag === "Foreign") {
    const { email, unsynced } = relation;
    return (
      <>
        <Heading title="Switch accounts?">
          This device shows the notes of {email}. They are put aside, not deleted, and come back when{" "}
          {email} signs in here again.
        </Heading>
        {unsynced > 0 && (
          <p className={styles.warning}>
            {plural(unsynced, "of these notes is", "of these notes are")} not synced yet, and only
            on this device.
          </p>
        )}
        <div className={styles.choices}>
          <Action onClick={() => send({ _tag: "Agreed" })}>Show the notes of {account.email}</Action>
          <Link onClick={() => send({ _tag: "SignOutAsked" })}>Sign out instead</Link>
        </div>
      </>
    );
  }
  const { notes, deleted } = relation;
  const what = [
    notes > 0 && plural(notes, "note"),
    deleted > 0 && plural(deleted, "deleted note"),
  ].filter(Boolean);
  return (
    <>
      <Heading title="Add the notes on this device?">
        {what.join(" and ")} on this device will be added to the notes of {account.email}. Where a
        day has a note in both, you get both texts.
      </Heading>
      <div className={styles.choices}>
        <Action onClick={() => send({ _tag: "Agreed" })}>Add them</Action>
        <Link onClick={() => send({ _tag: "SignOutAsked" })}>
          Sign out, and keep them only here
        </Link>
      </div>
    </>
  );
}

/** Work that goes on by itself, unless it fails. */
function Working({ title, error, send }: {
  readonly title: string;
  readonly error: AccountError | null;
  readonly send: Send;
}) {
  return (
    <>
      <Heading title={title}>{error ? undefined : "This takes a moment."}</Heading>
      {error && (
        <div className={styles.choices}>
          <Problem error={error} />
          <Action onClick={() => send({ _tag: "Retry" })}>Try again</Action>
          <Link onClick={() => send({ _tag: "SignOutAsked" })}>Sign out</Link>
        </div>
      )}
    </>
  );
}

function SignOut({ scene, send }: Props<"SignOut">) {
  const { account, unsynced, hidesNotes, isBusy, error } = scene;
  if (unsynced === null) {
    return (
      <>
        <Heading title="Sign out?">
          {error ? undefined : "Your last changes are being synced first."}
        </Heading>
        <Problem error={error} />
        {error && <Action onClick={() => send({ _tag: "SignOutAsked" })}>Try again</Action>}
      </>
    );
  }
  return (
    <>
      <Heading title="Sign out?">
        {hidesNotes
          ? `The notes of ${account.email} are no longer shown here, and come back when you sign in on this device again.`
          : "The notes on this device stay as they are."}
      </Heading>
      {unsynced > 0 && (
        <p className={styles.warning}>
          {plural(unsynced, "note is", "notes are")} not synced yet, and only on this device. Do not
          clear the data of this browser before you have signed in again.
        </p>
      )}
      {hidesNotes && (
        <Note>
          The notes stay in this browser, where somebody else who uses it could still get at them.
        </Note>
      )}
      <Problem error={error} />
      <Action isBusy={isBusy} onClick={() => send({ _tag: "SignOutConfirmed" })}>
        Sign out
      </Action>
    </>
  );
}

function Linked({ scene, state, send }: Props<"Linked"> & { readonly state: AccountState }) {
  const { account, task } = scene;
  switch (task?._tag) {
    case undefined:
      return null;
    case "ChangePassword":
      return (
        <>
          <Heading title="Change password">Your recovery key stays the same.</Heading>
          <PasswordForm
            email={account.email}
            asksCurrent
            isBusy={task.isBusy}
            error={task.error}
            send={send}
          />
        </>
      );
    case "PasswordChanged":
      return (
        <>
          <Heading title="Password updated">
            Use it the next time you sign in. Your recovery key stays the same.
          </Heading>
          <Action onClick={() => send({ _tag: "Closed" })}>Done</Action>
        </>
      );
    case "Details": {
      const indicator = describe(state);
      return (
        <>
          <Heading title={indicator?.label ?? "Sync"}>{indicator?.detail}</Heading>
          <Problem error={task.error} />
          <Action
            isBusy={state.sync?._tag === "Syncing"}
            onClick={() => send({ _tag: "SyncClicked" })}
          >
            Sync now
          </Action>
        </>
      );
    }
  }
}

function content(state: AccountState, send: Send, hasOldAccounts: boolean): ReactNode {
  const { scene } = state;
  switch (scene._tag) {
    case "Starting":
    case "Leaving":
      return null;
    case "SignedOut":
      return <SignIn scene={scene} send={send} hasOldAccounts={hasOldAccounts} />;
    case "EmailSent":
      return <EmailSent scene={scene} send={send} hasOldAccounts={hasOldAccounts} />;
    case "Returning":
      return <Returning scene={scene} send={send} />;
    case "PasswordNeeded":
      return <PasswordNeeded scene={scene} send={send} />;
    case "NewPassword":
      return <NewPassword scene={scene} send={send} />;
    case "Finding":
    case "Preparing":
      return <Working title="Looking for your notes" error={scene.error} send={send} />;
    case "Locked":
      return <Locked scene={scene} send={send} />;
    case "ShowKey":
      return <ShowKey scene={scene} send={send} />;
    case "TypeKey":
      return <TypeKey scene={scene} send={send} />;
    case "Storing":
      return <Working title="Turning on sync" error={scene.error} send={send} />;
    case "Asking":
      return <Asking scene={scene} send={send} />;
    case "Moving":
      return <Working title="Bringing your notes together" error={scene.error} send={send} />;
    case "SignOut":
      return <SignOut scene={scene} send={send} />;
    case "Linked":
      return <Linked scene={scene} state={state} send={send} />;
  }
}

/**
 * Everything about the account that needs an answer, one step at a time. `hasOldAccounts`:
 * people may come with an account of the old app.
 */
export function AccountDialog({ hasOldAccounts }: { readonly hasOldAccounts: boolean }) {
  const [state, send] = useActor(useService(Accounts));
  if (!state.isOpen) return null;
  const shown = content(state, send, hasOldAccounts);
  // Between two steps there may be nothing to draw. The dialog has not ended then.
  if (!shown) return <OpenDialog />;
  return (
    // Each step starts with the focus on it, so that it is read out.
    <Dialog
      key={state.scene._tag}
      label="Account"
      onClose={() => send({ _tag: "Closed" })}
      fillsPhone
    >
      <div className={styles.step}>{shown}</div>
    </Dialog>
  );
}
