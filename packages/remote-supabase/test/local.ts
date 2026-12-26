import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { JournalId } from "@ichinichi/contracts";
import { Client } from "pg";

/**
 * The throwaway Supabase started by scripts/local-supabase.sh. Tests that need it
 * are skipped without these variables, and refuse to touch any other machine.
 */
function findLocal() {
  const {
    TEST_SUPABASE_URL: url,
    TEST_SUPABASE_ANON_KEY: anonKey,
    TEST_SUPABASE_DB_URL: dbUrl,
  } = process.env;
  if (!url || !anonKey || !dbUrl) return null;
  for (const address of [url, dbUrl]) {
    const { hostname } = new URL(address);
    if (!["127.0.0.1", "localhost", "host.docker.internal"].includes(hostname)) {
      throw new Error(`Tests may only use a local Supabase, not ${hostname}`);
    }
  }
  return { url, anonKey, dbUrl };
}

export const local = findLocal();

function settings() {
  if (!local) throw new Error("No local Supabase");
  return local;
}

export const newClient = () =>
  createClient(settings().url, settings().anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

export interface User {
  readonly id: string;
  readonly client: SupabaseClient;
  /** Another device of the same account. */
  readonly signInAgain: () => Promise<SupabaseClient>;
}

export async function newUser(): Promise<User> {
  const credentials = { email: `${crypto.randomUUID()}@example.test`, password: crypto.randomUUID() };
  const client = newClient();
  const { data, error } = await client.auth.signUp(credentials);
  if (error || !data.user) throw error ?? new Error("Not signed up");
  return {
    id: data.user.id,
    client,
    signInAgain: async () => {
      const second = newClient();
      const reply = await second.auth.signInWithPassword(credentials);
      if (reply.error) throw reply.error;
      return second;
    },
  };
}

export const newJournalId = () => JournalId.make(crypto.randomUUID());

export async function connectToDatabase(): Promise<Client> {
  const db = new Client({ connectionString: settings().dbUrl });
  await db.connect();
  return db;
}
