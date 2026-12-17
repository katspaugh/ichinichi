import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { migrateSessionJournal } from "../storage/deviceJournal";
import { reportError } from "../utils/errorReporter";

function createCloudClient(): SupabaseClient | null {
  const url = import.meta.env.VITE_SUPABASE_URL;
  const key = import.meta.env.VITE_SUPABASE_PUB_KEY;
  migrateSessionJournal(url);
  if (!url || !key) return null;
  try {
    return createClient(url, key);
  } catch (error) {
    reportError("cloud.initialize", error);
    return null;
  }
}

export const supabase = createCloudClient();
export type { SupabaseClient };
