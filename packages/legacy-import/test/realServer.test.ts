import { createClient } from "@supabase/supabase-js";
import { Effect, Redacted } from "effect";
import { expect, it } from "vitest";
import { importJournals, readCloud } from "../src/reader";
import {
  CLOUD_PASSWORD,
  EMAIL,
  golden,
  IMPORT_TIMEOUT,
  installServer,
  newJournal,
  runImport,
  SERVER,
} from "./oldApp";

/**
 * The other tests answer for the old server themselves. This one asks a real Supabase with the
 * tables and rules of the current app. It is skipped without the throwaway one that
 * `packages/remote-supabase/scripts/local-supabase.sh` starts, and refuses any other.
 */
const { TEST_SUPABASE_URL: url, TEST_SUPABASE_ANON_KEY: publicKey } = process.env;
if (url && !["127.0.0.1", "localhost", "host.docker.internal"].includes(new URL(url).hostname)) {
  throw new Error("Tests may only use a local Supabase");
}

/** Puts an account there as the current app would, with its own session and rights. */
async function newOldAccount(server: { url: string; publicKey: string }) {
  const { cloud } = golden();
  const client = createClient(server.url, server.publicKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const email = `${crypto.randomUUID()}@example.test`;
  const { data, error } = await client.auth.signUp({ email, password: CLOUD_PASSWORD });
  if (error || !data.user) throw error ?? new Error("Not signed up");
  const user = data.user.id;
  const mine = (text: string) => text.replaceAll(cloud.userId, user);
  const own = (rows: ReadonlyArray<Record<string, unknown>>) =>
    JSON.parse(mine(JSON.stringify(rows)));
  for (const [table, rows] of [
    ["user_keyrings", cloud.keyrings],
    ["notes", cloud.notes],
    ["note_images", cloud.images],
  ] as const) {
    const reply = await client.from(table).insert(own(rows));
    if (reply.error) throw new Error(`${table}: ${reply.error.message}`);
  }
  for (const [path, content] of Object.entries(cloud.files)) {
    const bytes = Buffer.from(content, "base64");
    const reply = await client.storage.from("note-images").upload(mine(path), bytes);
    if (reply.error) throw new Error(`${path}: ${reply.error.message}`);
  }
  /** Everything of the account, to see that reading changes nothing. */
  const rows = () =>
    Promise.all(
      ["user_keyrings", "notes", "note_images"].map(async (table) => {
        const { data } = await client.from(table).select("*");
        return (data ?? []).map((row) => JSON.stringify(row)).sort();
      }),
    );
  // The ids of images belong to one account on the whole server, so the next run needs them.
  const remove = async () => {
    const { data } = await client.from("note_images").delete().eq("user_id", user).select("id");
    if (data?.length !== cloud.images.length) throw new Error("Images are left on the server");
  };
  return { email, rows, remove };
}

const read = (server: { url: string; publicKey: string }, email: string, password: string) =>
  readCloud(server, email, Redacted.make(password), new Map());

const importInto = (journal: Effect.Success<ReturnType<typeof read>>) =>
  importJournals([journal]).pipe(Effect.provide(newJournal()));

it.skipIf(!url || !publicKey)(
  "a real server gives the same as the one in the other tests, and is only read",
  async () => {
    const server = { url: url!, publicKey: publicKey! };
    const { email, rows, remove } = await newOldAccount(server);
    const copy = async () => {
      const before = await rows();
      const real = await runImport(read(server, email, CLOUD_PASSWORD));
      const report = await runImport(importInto(real));
      expect(await rows()).toEqual(before);
      expect(await runImport(Effect.flip(read(server, email, "wrong")))).toMatchObject({
        _tag: "WrongSignIn",
      });
      return { real, report };
    };
    const { real, report } = await copy().finally(remove);

    installServer(golden().cloud);
    const made = await runImport(read(SERVER, EMAIL, CLOUD_PASSWORD));
    expect(real.notes).toEqual(made.notes);
    expect(real.unreadNotes).toEqual(made.unreadNotes);
    expect(real.images.map(({ id }) => id)).toEqual(made.images.map(({ id }) => id));
    expect(report).toEqual(await runImport(importInto(made)));
    expect(report.imported.length).toBeGreaterThan(0);
    expect(report.newImages).toBeGreaterThan(0);
  },
  IMPORT_TIMEOUT,
);
