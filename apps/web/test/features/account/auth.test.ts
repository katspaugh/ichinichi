import { AuthApiError, AuthRetryableFetchError, type SupabaseClient } from "@supabase/supabase-js";
import { runTest } from "@ichinichi/testing";
import { Effect, Redacted } from "effect";
import { describe, expect, it, vi } from "vitest";
import { makeAuth } from "../../../src/features/account/auth";
import { readSettings } from "../../../src/features/account/server";

const secret = Redacted.make("secret");
const session = { user: { id: "user-1", email: "ann@example.org" } };

const authWith = (methods: Record<string, () => Promise<unknown>>) =>
  makeAuth({ auth: methods } as unknown as SupabaseClient, "session-key", "https://app.example/");
const failing = (error: Error) => authWith({
  signInWithPassword: async () => ({ data: { session: null, user: null }, error }),
});

describe("signing in", () => {
  it("tells apart what the user can do something about", () =>
    runTest(
      Effect.gen(function* () {
        const cases: ReadonlyArray<readonly [Error, string]> = [
          [new AuthApiError("m", 400, "invalid_credentials"), "WrongCredentials"],
          [new AuthApiError("m", 400, "email_not_confirmed"), "EmailNotConfirmed"],
          [new AuthApiError("m", 422, "user_already_exists"), "AccountExists"],
          [new AuthApiError("m", 429, "over_request_rate_limit"), "TooManyAttempts"],
          [new AuthApiError("m", 429, undefined), "TooManyAttempts"],
          [new AuthApiError("m", 500, undefined), "Offline"],
          [new AuthRetryableFetchError("m", 0), "Offline"],
          [new AuthApiError("m", 422, "weak_password"), "Rejected"],
        ];
        for (const [given, expected] of cases) {
          const error = yield* Effect.flip(failing(given).signIn("a@b.c", secret));
          expect(error._tag).toBe(expected);
        }
        const thrown = authWith({ signInWithPassword: () => Promise.reject(new TypeError("fetch")) });
        expect((yield* Effect.flip(thrown.signIn("a@b.c", secret)))._tag).toBe("Offline");
      }),
    ));

  it("a session that cannot be looked at now is not a missing one", () =>
    runTest(
      Effect.gen(function* () {
        const offline = new AuthRetryableFetchError("m", 0);
        const unknown = authWith({ getSession: async () => ({ data: { session: null }, error: offline }) });
        expect((yield* Effect.flip(unknown.current))._tag).toBe("Offline");
        const ended = new AuthApiError("m", 400, "refresh_token_not_found");
        const gone = authWith({ getSession: async () => ({ data: { session: null }, error: ended }) });
        expect(yield* gone.current).toBeNull();
        const here = authWith({ getSession: async () => ({ data: { session }, error: null }) });
        expect(yield* here.current).toEqual({ id: "user-1", email: "ann@example.org" });
      }),
    ));

  it("sign-up says when the address is known, or has to be confirmed", () =>
    runTest(
      Effect.gen(function* () {
        const reply = (identities: unknown[]) =>
          authWith({ signUp: async () => ({ data: { session: null, user: { identities } }, error: null }) });
        expect(yield* reply([{}]).signUp("a@b.c", secret)).toBeNull();
        expect((yield* Effect.flip(reply([]).signUp("a@b.c", secret)))._tag).toBe("AccountExists");
      }),
    ));

  it("a password that was changed already counts as changed", () =>
    runTest(
      Effect.gen(function* () {
        const error = new AuthApiError("m", 422, "same_password");
        yield* authWith({ updateUser: async () => ({ data: {}, error }) }).changeSecret(secret);
      }),
    ));

  it("a link changes the session only once the server has named its account", () =>
    runTest(
      Effect.gen(function* () {
        const setSession = vi.fn(async () => ({ data: { session }, error: null }));
        const link = {
          _tag: "Session",
          purpose: "Reset",
          account: { id: "user-1", email: "ann@example.org" },
          accessToken: Redacted.make("access"),
          refreshToken: Redacted.make("refresh"),
        } as const;
        const open = (reply: unknown) =>
          authWith({ getUser: async () => reply, setSession }).openLink(link);
        const user = (id: string, email: string) => ({ data: { user: { id, email } }, error: null });

        const wrong = [user("user-2", "ann@example.org"), user("user-1", "eve@example.org")];
        for (const reply of wrong) {
          expect((yield* Effect.flip(open(reply)))._tag).toBe("LinkForOther");
        }
        const expired = new AuthApiError("m", 403, "bad_jwt");
        const refused = { data: { user: null }, error: expired };
        expect((yield* Effect.flip(open(refused)))._tag).toBe("LinkExpired");
        expect(setSession).not.toHaveBeenCalled();
        yield* open(user("user-1", "ann@example.org"));
        expect(setSession).toHaveBeenCalledOnce();
      }),
    ));

  it("signing out forgets the session even without a connection", () =>
    runTest(
      Effect.gen(function* () {
        const removeItem = vi.fn();
        vi.stubGlobal("localStorage", { removeItem });
        const error = new AuthRetryableFetchError("m", 0);
        yield* authWith({ signOut: async () => ({ error }) }).signOut;
        yield* authWith({ signOut: () => Promise.reject(new TypeError("fetch")) }).signOut;
        expect(removeItem.mock.calls).toEqual([["session-key"], ["session-key"]]);
        vi.unstubAllGlobals();
      }),
    ));
});

it("a build without a server has no account feature", () => {
  expect(readSettings({})).toBeNull();
  expect(readSettings({ VITE_SUPABASE_URL: "https://x.example", VITE_SUPABASE_PUB_KEY: "" })).toBeNull();
  const env = { VITE_SUPABASE_URL: "https://x.example", VITE_SUPABASE_PUB_KEY: "k" };
  expect(readSettings(env)).toEqual({ url: "https://x.example", key: "k" });
});
