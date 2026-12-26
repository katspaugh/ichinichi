import { Data, Effect } from "effect";
import { isAuthRetryableFetchError, type SupabaseClient } from "@supabase/supabase-js";
import { Offline, Rejected, Unauthorized, type RemoteError } from "@ichinichi/contracts";

/**
 * The server did not accept the token, or says this user may not do this. `reason`
 * is what that means if a fresh token does not help.
 */
class Denied extends Data.TaggedError("Denied")<{ readonly reason: RemoteError }> {}

type RequestError = RemoteError | Denied;

/** No status at all means the request never got an answer. */
const isOutage = (status: number) =>
  !status || status === 408 || status === 429 || status >= 500;

export function databaseError(status: number, message: string): RequestError {
  if (isOutage(status)) return new Offline();
  if (status === 401) return new Denied({ reason: new Unauthorized() });
  return new Rejected({ message });
}

/**
 * Storage answers an expired token with 403, or with 404 for the bucket, just as
 * it answers a lack of rights. Its real status is in the body, as text.
 */
export function storageError(error: { statusCode?: string; status?: number; message: string }): RequestError {
  const status = Number(error.statusCode) || error.status || 0;
  if (isOutage(status)) return new Offline();
  if (status === 401) return new Denied({ reason: new Unauthorized() });
  const reason = new Rejected({ message: error.message });
  return status === 403 || status === 404 ? new Denied({ reason }) : reason;
}

/** Runs a client call. The client reports failures as values, so a throw means no answer. */
export const request = <A>(call: (signal: AbortSignal) => PromiseLike<A>) =>
  Effect.tryPromise({ try: async (signal) => call(signal), catch: () => new Offline() });

/** A session that cannot be renewed for lack of a connection has not ended. */
const sessionError = (error: unknown) =>
  isAuthRetryableFetchError(error) ? new Offline() : new Unauthorized();

/**
 * Runs requests as the signed-in user. Without a session the client would silently
 * go on as an anonymous user, so that is checked first. A refused token is renewed
 * once: the client goes by the device's clock, which may be wrong.
 */
export const asUser = Effect.fnUntraced(function* <A>(
  client: SupabaseClient,
  use: (userId: string) => Effect.Effect<A, RequestError>,
): Effect.fn.Return<A, RemoteError> {
  const { data, error } = yield* request(() => client.auth.getSession());
  if (!data.session) return yield* sessionError(error);
  const work = use(data.session.user.id);
  return yield* work.pipe(
    Effect.catchTag("Denied", () =>
      request(() => client.auth.refreshSession()).pipe(
        Effect.flatMap((renewed) =>
          renewed.error ? Effect.fail(sessionError(renewed.error)) : work,
        ),
        Effect.catchTag("Denied", ({ reason }) => Effect.fail(reason)),
      ),
    ),
  );
});
