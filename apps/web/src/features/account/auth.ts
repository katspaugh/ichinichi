import { Offline, Rejected, Unauthorized, type RemoteError } from "@ichinichi/contracts";
import { isAuthError, type AuthError, type Session, type SupabaseClient } from "@supabase/supabase-js";
import { Effect, Redacted } from "effect";
import {
  AccountExists,
  EmailNotConfirmed,
  InvalidEmail,
  LinkExpired,
  LinkForOther,
  TooManyAttempts,
  WrongCredentials,
  type SignInError,
} from "./errors";
import type { SessionLink } from "./link";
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
  /**
   * Signs in with a link, but only as the account that it names. Until the server has
   * confirmed that, nothing changes for whoever is signed in.
   */
  openLink(link: SessionLink): Effect.Effect<void, SignInError | LinkForOther>;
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

  openLink: Effect.fnUntraced(function* ({ account, accessToken, refreshToken }) {
    const token = Redacted.value(accessToken);
    const expired = Effect.mapError((error: SignInError) =>
      error._tag === "Offline" ? error : new LinkExpired(),
    );
    // Asks about this token alone. The session of the client stays as it is.
    const { user } = yield* call(() => client.auth.getUser(token)).pipe(expired);
    if (user?.id !== account.id || user.email !== account.email) return yield* new LinkForOther();
    yield* call(() =>
      client.auth.setSession({
        access_token: token,
        refresh_token: Redacted.value(refreshToken),
      }),
    ).pipe(expired);
  }),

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
