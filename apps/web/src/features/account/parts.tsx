import type { ComponentProps, ReactNode } from "react";
import { Button } from "../../ui/Button";
import styles from "./AccountDialog.module.css";
import { explainAccountError, type AccountError } from "./errors";

export function Heading({ title, children }: { readonly title: string; readonly children?: ReactNode }) {
  return (
    <>
      <h2 className={styles.title}>{title}</h2>
      {children && <p className={styles.helper}>{children}</p>}
    </>
  );
}

export function Problem({ error }: { readonly error: AccountError | null }) {
  return error ? (
    <p className={styles.error} role="alert">
      {explainAccountError(error)}
    </p>
  ) : null;
}

/** The browser keeps what is typed, so that no secret ends up in the app's state. */
export function Field({
  label,
  name,
  ...props
}: ComponentProps<"input"> & { readonly label: string; readonly name: string }) {
  const id = `account-${name}`;
  return (
    <>
      <label className={styles.label} htmlFor={id}>
        {label}
      </label>
      <input id={id} name={name} className={styles.input} required {...props} />
    </>
  );
}

/** Tells password managers which account a password is for. */
export const EmailForManagers = ({ email }: { readonly email: string }) => (
  <input type="email" name="email" autoComplete="username" value={email} readOnly hidden />
);

export function Form({
  action,
  isBusy = false,
  error,
  onSubmit,
  children,
}: {
  readonly action: string;
  readonly isBusy?: boolean;
  readonly error: AccountError | null;
  /** Reads one field by its name. */
  readonly onSubmit: (read: (name: string) => string) => void;
  readonly children: ReactNode;
}) {
  return (
    <form
      className={styles.form}
      onSubmit={(event) => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        onSubmit((name) => String(fields.get(name) ?? ""));
      }}
    >
      {children}
      <Problem error={error} />
      <Action isBusy={isBusy} type="submit">
        {action}
      </Action>
    </form>
  );
}

/** The one button that goes on. */
export function Action({
  isBusy = false,
  children,
  ...props
}: ComponentProps<typeof Button> & { readonly isBusy?: boolean }) {
  return (
    <Button className={styles.action} variant="primary" disabled={isBusy} {...props}>
      {isBusy ? "Working..." : children}
    </Button>
  );
}

export function Link(props: ComponentProps<"button">) {
  return <button type="button" className={styles.toggle} {...props} />;
}

export const Note = ({ children }: { readonly children: ReactNode }) => (
  <p className={styles.note}>{children}</p>
);
