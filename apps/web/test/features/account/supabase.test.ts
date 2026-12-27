// @vitest-environment jsdom
import { JournalId } from "@ichinichi/contracts";
import { runTest } from "@ichinichi/testing";
import { createClient } from "@supabase/supabase-js";
import { Effect, Redacted } from "effect";
import { beforeEach, describe, expect, it } from "vitest";
import type { SessionLink } from "../../../src/features/account/link";
import { asAccount } from "../../../src/features/account/server";
import { connectSupabase } from "../../../src/features/account/supabase";

/** The throwaway server of packages/remote-supabase/scripts/local-supabase.sh, and no other. */
function findLocal() {
  const { TEST_SUPABASE_URL: url, TEST_SUPABASE_ANON_KEY: key } = process.env;
  if (!url || !key) return null;
  const { hostname } = new URL(url);
  if (!["127.0.0.1", "localhost", "host.docker.internal"].includes(hostname)) {
    throw new Error(`Tests may only use a local Supabase, not ${hostname}`);
  }
  return { url, key };
}
const local = findLocal();

const secretOf = () => Redacted.make(crypto.randomUUID());
const emailOf = () => `${crypto.randomUUID()}@example.test`;

describe.skipIf(!local)("accounts on a real server", () => {
  const settings = local ?? { url: "", key: "" };
  const connect = connectSupabase(settings);
  beforeEach(() => localStorage.clear());

  /** The session of another device, as a link in an email would carry it. */
  const linkOf = async (email: string, secret: Redacted.Redacted<string>): Promise<SessionLink> => {
    const client = createClient(settings.url, settings.key, { auth: { persistSession: false } });
    const { data } = await client.auth.signInWithPassword({ email, password: Redacted.value(secret) });
    if (!data.session || !data.user) throw new Error("No session");
    return {
      _tag: "Session",
      purpose: "Reset",
      account: { id: data.user.id, email },
      accessToken: Redacted.make(data.session.access_token),
      refreshToken: Redacted.make(data.session.refresh_token),
    };
  };

  it("signs up, changes the password, and signs in again", () =>
    runTest(
      Effect.gen(function* () {
        const [email, first, second] = [emailOf(), secretOf(), secretOf()];
        const { auth } = yield* connect;
        expect(yield* auth.current).toBeNull();
        const account = yield* auth.signUp(email, first);
        expect(account?.email).toBe(email);
        expect(yield* auth.current).toEqual(account);
        expect((yield* Effect.flip(auth.signUp(email, second)))._tag).toBe("AccountExists");

        yield* auth.changeSecret(second);
        // Once more, as after an answer that got lost.
        yield* auth.changeSecret(second);
        yield* auth.signOut;
        expect(yield* auth.current).toBeNull();
        expect(Object.keys(localStorage)).toEqual([]);
        expect((yield* Effect.flip(auth.signIn(email, first)))._tag).toBe("WrongCredentials");
        expect(yield* auth.signIn(email, second)).toEqual(account);
      }),
    ));

  it("a link opens a session only for the account that it names", () =>
    runTest(
      Effect.gen(function* () {
        const [ann, bob, secret] = [emailOf(), emailOf(), secretOf()];
        const { auth } = yield* connect;
        yield* auth.signUp(ann, secret);
        const bobs = yield* auth.signUp(bob, secret);
        const link = yield* Effect.promise(() => linkOf(ann, secret));

        const forged = { ...link, account: { ...link.account, email: bob } };
        expect((yield* Effect.flip(auth.openLink(forged)))._tag).toBe("LinkForOther");
        const broken = { ...link, accessToken: Redacted.make("a.b.c") };
        expect((yield* Effect.flip(auth.openLink(broken)))._tag).toBe("LinkExpired");
        expect(yield* auth.current).toEqual(bobs);

        yield* auth.openLink(link);
        expect(yield* auth.current).toEqual(link.account);
      }),
    ));

  it("keeps the keys of a journal, and gives them to nobody else", () =>
    runTest(
      Effect.gen(function* () {
        const [ann, bob, secret] = [emailOf(), emailOf(), secretOf()];
        const connection = yield* connect;
        const { auth } = connection;
        const account = (yield* auth.signUp(ann, secret))!;
        const { directory } = asAccount(connection, account);
        const entry = {
          journalId: JournalId.make(crypto.randomUUID()),
          passwordSlot: [{ v: 1, invented: "new" }, { v: 1, invented: "old" }],
          recoverySlot: { v: 1 },
          receipt: { v: 1 },
        };
        yield* directory.create(entry);
        yield* directory.create(entry);
        expect(yield* directory.list).toEqual([entry]);
        const passwordSlot = [{ v: 1, invented: "new" }];
        yield* directory.update(entry.journalId, { passwordSlot });
        expect(yield* directory.list).toEqual([{ ...entry, passwordSlot }]);

        // Somebody else signs in, in another tab.
        yield* auth.signUp(bob, secret);
        expect((yield* Effect.flip(directory.list))._tag).toBe("Unauthorized");
        expect(yield* connection.directory.list).toEqual([]);
      }),
    ));
});
