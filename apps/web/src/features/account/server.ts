import { Offline, RemoteJournal, Unauthorized } from "@ichinichi/contracts";
import { JournalDirectory, SupabaseDirectory, SupabaseRemote } from "@ichinichi/remote-supabase";
import { Context, Effect, Layer, Scope } from "effect";
import { makeAuth, type Auth } from "./auth";
import { buildApart } from "./journals";
import type { Account } from "./registry";

export interface Connection {
  readonly auth: Auth;
  readonly directory: JournalDirectory["Service"];
  readonly remote: RemoteJournal["Service"];
}

/**
 * The connection for work on one account. Another tab may have signed in as somebody
 * else, and the client goes by whoever is signed in. Nobody's keys may end up there.
 */
export function asAccount({ auth, directory, remote }: Connection, { id }: Account): Connection {
  const checked = <A, E>(work: Effect.Effect<A, E>) =>
    Effect.flatMap(
      auth.current,
      (now): Effect.Effect<A, E | Unauthorized> =>
        now?.id === id ? work : Effect.fail(new Unauthorized()),
    );
  return {
    auth: { ...auth, changeSecret: (secret) => checked(auth.changeSecret(secret)) },
    directory: {
      list: checked(directory.list),
      create: (entry) => checked(directory.create(entry)),
      update: (journalId, changes) => checked(directory.update(journalId, changes)),
    },
    remote,
  };
}

/** The server that accounts live on. */
export class Server extends Context.Service<
  Server,
  {
    /** Loads the client when it is first needed. `Offline` if that fails; try again. */
    readonly connect: Effect.Effect<Connection, Offline>;
  }
>()("@ichinichi/web/Server") {}

export interface ServerSettings {
  readonly url: string;
  readonly key: string;
}

/** Null in a build that has no server. The app then works without accounts. */
export function readSettings(env: Record<string, unknown>): ServerSettings | null {
  const { VITE_SUPABASE_URL: url, VITE_SUPABASE_PUB_KEY: key } = env;
  return typeof url === "string" && url && typeof key === "string" && key ? { url, key } : null;
}

/** Unlike the current app's, whose session this app must neither use nor end. */
export const SESSION_KEY = "ichinichi-sealed-session";

export const layer = ({ url, key }: ServerSettings): Layer.Layer<Server> =>
  Layer.effect(
    Server,
    Effect.gen(function* () {
      const scope = yield* Effect.scope;
      let known: Connection | null = null;
      const load = Effect.gen(function* () {
        const { createClient } = yield* Effect.tryPromise({
          try: () => import("@supabase/supabase-js"),
          catch: () => new Offline(),
        });
        // Another call may have been faster. Two clients would fight over the session.
        if (known) return known;
        const client = createClient(url, key, {
          auth: { storageKey: SESSION_KEY, detectSessionInUrl: false, flowType: "implicit" },
        });
        known = {
          auth: makeAuth(client, SESSION_KEY, location.origin + location.pathname),
          directory: Context.get(
            yield* buildApart(SupabaseDirectory.layer(client)).pipe(Scope.provide(scope)),
            JournalDirectory,
          ),
          remote: Context.get(
            yield* buildApart(SupabaseRemote.layer(client)).pipe(Scope.provide(scope)),
            RemoteJournal,
          ),
        };
        return known;
      });
      return Server.of({ connect: Effect.suspend(() => (known ? Effect.succeed(known) : load)) });
    }),
  );
