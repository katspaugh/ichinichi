import { Offline, Unauthorized, type RemoteJournal } from "@ichinichi/contracts";
import type { JournalDirectory } from "@ichinichi/remote-supabase";
import { Context, Effect, Layer, Scope, Semaphore } from "effect";
import type { Auth } from "./auth";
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

export const layer = (settings: ServerSettings): Layer.Layer<Server> =>
  Layer.effect(
    Server,
    Effect.gen(function* () {
      const scope = yield* Effect.scope;
      // One at a time: two clients would fight over the session.
      const turn = yield* Semaphore.make(1);
      let known: Connection | null = null;
      const load = Effect.gen(function* () {
        if (known) return known;
        const { connectSupabase } = yield* Effect.tryPromise({
          try: () => import("./supabase"),
          catch: () => new Offline(),
        });
        known = yield* connectSupabase(settings).pipe(Scope.provide(scope));
        return known;
      });
      return Server.of({ connect: turn.withPermit(load) });
    }),
  );
