import { RemoteJournal } from "@ichinichi/contracts";
import { JournalDirectory, SupabaseDirectory, SupabaseRemote } from "@ichinichi/remote-supabase";
import { createClient } from "@supabase/supabase-js";
import { Context, Effect, type Scope } from "effect";
import { makeAuth } from "./auth";
import { buildApart } from "./journals";
import type { Connection, ServerSettings } from "./server";

/** Unlike the current app's, whose session this app must neither use nor end. */
const SESSION_KEY = "ichinichi-sealed-session";

/** Loaded only when it is needed: the client is large, and many never have an account. */
export const connectSupabase = Effect.fnUntraced(function* ({
  url,
  key,
}: ServerSettings): Effect.fn.Return<Connection, never, Scope.Scope> {
  const client = createClient(url, key, {
    auth: { storageKey: SESSION_KEY, detectSessionInUrl: false, flowType: "implicit" },
  });
  return {
    auth: makeAuth(client, SESSION_KEY, location.origin + location.pathname),
    directory: Context.get(yield* buildApart(SupabaseDirectory.layer(client)), JournalDirectory),
    remote: Context.get(yield* buildApart(SupabaseRemote.layer(client)), RemoteJournal),
  };
});
