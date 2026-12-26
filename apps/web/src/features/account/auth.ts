import { Offline, Rejected, Unauthorized, type RemoteError } from "@ichinichi/contracts";
import { isAuthError, type AuthError, type Session, type SupabaseClient } from "@supabase/supabase-js";
import { Effect, Redacted } from "effect";
import {
  AccountExists,
  EmailNotConfirmed,
  InvalidEmail,
  LinkExpired,
  TooManyAttempts,
  WrongCredentials,
  type SignInError,
} from "./errors";
import type { EmailLink } from "./link";
import type { Account } from "./registry";

/** Stands in for the password. The server never sees the password itself. */
export type LoginSecret = Redacted.Redacted<string>;

export interface Auth {
  /** Null if nobody is signed in. `Offline` if that cannot be found out now. */
  readonly current: Effect.Effect<Account | null, RemoteError>;
  signIn(email: string, secret: LoginSecret): Effect.Effect<Account, SignInError>;
  /** Null if the user has to open the link in an email first. */
  signUp(email: string, secret: LoginSecret): Effect.Effect<Account | null, SignInError>;
  sendReset(email: string): Effect.Effect<void, SignInError>;
  openLink(link: EmailLink): Effect.Effect<Account, SignInError>;
  changeSecret(secret: LoginSecret): Effect.Effect<void, SignInError>;
  /** Forgets the session on this device, connection or not. */
  readonly signOut: Effect.Effect<void>;
}

function toError(error: AuthError): SignInError {
  switch (error.code) {
    case "invalid_credentials":
      return new WrongCredentials();
    case "user_already_exists":
    case "email_exists":
      return new AccountExists();
    case "email_not_confirmed":
      return new EmailNotConfirmed();
    case "email_address_invalid":
    case "validation_failed":
      return new InvalidEmail();
    case "over_request_rate_limit":
    case "over_email_send_rate_limit":
      return new TooManyAttempts();
    case "otp_expired":
      return new LinkExpired();
    default:
  }
  if (error.name === "AuthSessionMissingError") return new Unauthorized();
  const { status } = error;
  if (!status || status >= 500) return new Offline();
  if (status === 429) return new TooManyAttempts();
  if (status === 401 || status === 403) return new Unauthorized();
  return new Rejected({ message: error.message });
}

/** The client reports most failures as values. A throw means that no answer came. */
const call = <R extends { readonly data: unknown; readonly error: AuthError | null }>(
  request: () => Promise<R>,
): Effect.Effect<R["data"], SignInError> =>
  Effect.tryPromise({
    try: request,
    catch: (error) => (isAuthError(error) ? toError(error) : new Offline()),
  }).pipe(
    Effect.flatMap(({ data, error }) => (error ? Effect.fail(toError(error)) : Effect.succeed(data))),
  );

const accountOf = ({ user }: Session): Account => ({ id: user.id, email: user.email ?? "" });

const signedIn = ({ session }: { readonly session: Session | null }) =>
  session ? Effect.succeed(accountOf(session)) : Effect.fail(new Unauthorized());

/** `returnTo` is the address that links in emails lead to. */
export const makeAuth = (client: SupabaseClient, storageKey: string, returnTo: string): Auth => ({
  current: call(() => client.auth.getSession()).pipe(
    Effect.map(({ session }) => session && accountOf(session)),
    // Only a lack of connection leaves the question open. Anything else ends a session.
    Effect.catch((error) =>
      error._tag === "Offline" ? Effect.fail(error) : Effect.succeed(null),
    ),
  ),

  signIn: (email, secret) =>
    call(() => client.auth.signInWithPassword({ email, password: Redacted.value(secret) })).pipe(
      Effect.flatMap(signedIn),
    ),

  signUp: Effect.fnUntraced(function* (email, secret) {
    const { session, user } = yield* call(() =>
      client.auth.signUp({
        email,
        password: Redacted.value(secret),
        options: { emailRedirectTo: returnTo },
      }),
    );
    if (session) return accountOf(session);
    // How the server says, without an error, that it knows this address already.
    if (user?.identities?.length === 0) return yield* new AccountExists();
    return null;
  }),

  sendReset: (email) =>
    Effect.asVoid(call(() => client.auth.resetPasswordForEmail(email, { redirectTo: returnTo }))),

  openLink: (link) =>
    link._tag === "Expired"
      ? Effect.fail(new LinkExpired())
      : call(() =>
          client.auth.setSession({
            access_token: Redacted.value(link.accessToken),
            refresh_token: Redacted.value(link.refreshToken),
          }),
        ).pipe(
          Effect.flatMap(signedIn),
          Effect.mapError((error) => (error._tag === "Offline" ? error : new LinkExpired())),
        ),

  changeSecret: (secret) =>
    Effect.tryPromise({
      try: () => client.auth.updateUser({ password: Redacted.value(secret) }),
      catch: () => new Offline(),
    }).pipe(
      Effect.flatMap(({ error }) =>
        // Changed by an earlier try whose answer got lost.
        error && error.code !== "same_password" ? Effect.fail(toError(error)) : Effect.void,
      ),
    ),

  signOut: Effect.promise(async () => {
    const { error } = await client.auth
      .signOut({ scope: "local" })
      .catch((cause: unknown) => ({ error: cause }));
    // Without a connection the client keeps the session. This device must forget it.
    if (error) localStorage.removeItem(storageKey);
  }),
});
