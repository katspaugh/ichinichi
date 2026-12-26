import { Context, Effect, Layer } from "effect";
import { createClient } from "@supabase/supabase-js";
import { BlobId, JournalId, RecordId, RemoteJournal } from "@ichinichi/contracts";
import { envelope, runTest } from "@ichinichi/testing";
import { describe, expect, it, vi } from "vitest";
import { SupabaseRemote } from "../src/index";
import { packEnvelope, unpackEnvelope } from "../src/wire";

const journalId = JournalId.make("11111111-1111-4111-8111-111111111111");
const blobId = BlobId.make("22222222-2222-4222-8222-222222222222");
const recordId = RecordId.make("r1");
const NOWHERE = "http://server.invalid";

type Answer = (request: { path: string; token: string | null }) => Response | Error;
const json = (status: number, body: unknown) => Response.json(body, { status });
const storageAnswer = (statusCode: string, message: string) =>
  json(400, { statusCode, error: "x", message });

const token = (name: string, expiresIn: number) => {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const exp = Math.floor(Date.now() / 1000) + expiresIn;
  return `${part({ alg: "HS256", typ: "JWT" })}.${part({ sub: "user", exp, name })}.c2ln`;
};
const session = (name: string, expiresIn: number) => ({
  access_token: token(name, expiresIn),
  refresh_token: `refresh-${name}`,
  token_type: "bearer",
  expires_in: expiresIn,
  expires_at: Math.floor(Date.now() / 1000) + expiresIn,
  user: { id: "user", aud: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "" },
});

/** A client whose server is `answer`. It starts signed in, with a token called "old". */
const connect = Effect.fnUntraced(function* (answer: Answer, expiresIn = 3600) {
  const stored = new Map([["session", JSON.stringify(session("old", expiresIn))]]);
  const requests: string[] = [];
  const client = createClient(NOWHERE, "anon", {
    auth: {
      autoRefreshToken: false,
      storageKey: "session",
      storage: {
        getItem: (key) => stored.get(key) ?? null,
        setItem: (key, value) => void stored.set(key, value),
        removeItem: (key) => void stored.delete(key),
      },
    },
    global: {
      fetch: async (input, init) => {
        const path = new URL(input instanceof Request ? input.url : input).pathname;
        const [, claims] = new Headers(init?.headers).get("Authorization")?.split(".") ?? [];
        requests.push(path);
        const reply = answer({
          path,
          token: claims ? JSON.parse(Buffer.from(claims, "base64url").toString()).name : null,
        });
        if (reply instanceof Error) throw reply;
        return reply;
      },
    },
  });
  const remote = Context.get(yield* Layer.build(SupabaseRemote.layer(client)), RemoteJournal);
  return { remote, requests };
});
const tagOf = <A, E extends { _tag: string }>(effect: Effect.Effect<A, E>) =>
  Effect.map(Effect.flip(effect), (error) => error._tag);

describe("what an answer means", () => {
  it.each([
    ["no connection", () => new TypeError("fetch failed"), "Offline"],
    ["an outage", () => json(503, { message: "down" }), "Offline"],
    ["too many requests", () => json(429, { message: "slow down" }), "Offline"],
    ["a refusal", () => json(400, { message: "no" }), "Rejected"],
    ["nonsense", () => json(200, [{ hello: 1 }]), "Rejected"],
  ] as const)("%s", (_name, answer, tag) =>
    runTest(
      Effect.gen(function* () {
        const { remote } = yield* connect(answer);
        expect(yield* tagOf(remote.pull(journalId, null, 5))).toBe(tag);
        expect(yield* tagOf(remote.push(journalId, recordId, 0, envelope()))).toBe(tag);
      }),
    ),
  );

  it("treats storage outages as such too", () =>
    runTest(
      Effect.gen(function* () {
        for (const answer of [() => new TypeError("fetch failed"), () => storageAnswer("503", "down")]) {
          const { remote } = yield* connect(answer);
          expect(yield* tagOf(remote.putBlob(journalId, blobId, envelope()))).toBe("Offline");
          expect(yield* tagOf(remote.getBlob(journalId, blobId))).toBe("Offline");
        }
      }),
    ));
});

describe("a token the server no longer accepts", () => {
  /** What the local stack answers to an expired token. */
  const expired: Record<string, () => Response> = {
    rest: () => json(401, { code: "PGRST303", message: "JWT expired" }),
    storage: () => storageAnswer("404", "Bucket not found"),
  };
  const area = (path: string) => (path.startsWith("/storage") ? "storage" : "rest");

  it("is renewed once, although this device believes it is still good", () =>
    runTest(
      Effect.gen(function* () {
        const { remote } = yield* connect(({ path, token: name }) => {
          if (path === "/auth/v1/token") return json(200, session("new", 3600));
          if (name === "old") return expired[area(path)]();
          return area(path) === "rest" ? json(200, []) : storageAnswer("404", "Object not found");
        });
        expect(yield* remote.getBlob(journalId, blobId)).toBeNull();
        expect((yield* remote.pull(journalId, null, 5)).records).toEqual([]);
      }),
    ));

  it("means signed out if it cannot be renewed", () =>
    runTest(
      Effect.gen(function* () {
        const { remote } = yield* connect(({ path }) =>
          path === "/auth/v1/token"
            ? json(400, { code: "refresh_token_not_found", message: "Invalid Refresh Token" })
            : expired[area(path)](),
        );
        expect(yield* tagOf(remote.pull(journalId, null, 5))).toBe("Unauthorized");
      }),
    ));

  it("means a refusal if a fresh one changes nothing", () =>
    runTest(
      Effect.gen(function* () {
        const { remote, requests } = yield* connect(({ path }) =>
          path === "/auth/v1/token"
            ? json(200, session("new", 3600))
            : storageAnswer("403", "new row violates row-level security policy"),
        );
        expect(yield* tagOf(remote.putBlob(journalId, blobId, envelope()))).toBe("Rejected");
        expect(requests).toHaveLength(3);
      }),
    ));

  it("does not sign the user out while offline", async () => {
    // The client retries for half a minute before it gives up, and logs each try.
    vi.useFakeTimers();
    const log = vi.spyOn(console, "error").mockReturnValue();
    try {
      const tag = Effect.runPromise(
        Effect.gen(function* () {
          const { remote } = yield* connect(() => new TypeError("fetch failed"), -60);
          return yield* tagOf(remote.pull(journalId, null, 5));
        }).pipe(Effect.scoped),
      );
      await vi.advanceTimersByTimeAsync(60_000);
      expect(await tag).toBe("Offline");
    } finally {
      log.mockRestore();
      vi.useRealTimers();
    }
  });
});

it("a page with a damaged record still gives the others, and the damaged one as unreadable", () =>
  runTest(
    Effect.gen(function* () {
      const row = { seq: 1, v: 1, key_id: "k", nonce: "bg==", ciphertext: "Yw==" };
      const { remote } = yield* connect(() =>
        json(200, [
          { ...row, record_id: "a", change: 1 },
          { ...row, record_id: "b", change: 2, nonce: "?", ciphertext: "not base64" },
          { ...row, record_id: "c", change: 3 },
        ]),
      );
      const page = yield* remote.pull(journalId, null, 10);
      expect(page.cursor).toBe("3");
      expect(page.records.map((record) => record.recordId)).toEqual(["a", "b", "c"]);
      expect(new TextDecoder().decode(page.records[1].envelope.ciphertext)).toBe("not base64");
      expect(page.records[2].envelope).toEqual(page.records[0].envelope);
    }),
  ));

describe("a blob file", () => {
  it("holds the whole envelope", () =>
    runTest(
      Effect.gen(function* () {
        for (const v of [1, 2, 70_000, 2 ** 32 + 1, Number.MAX_SAFE_INTEGER]) {
          const sealed = { ...envelope("image"), v };
          expect(yield* unpackEnvelope(packEnvelope(sealed))).toEqual(sealed);
        }
      }),
    ));

  it("is refused when it is cut short", () =>
    runTest(
      Effect.gen(function* () {
        const file = packEnvelope(envelope());
        for (const length of [0, 7, 8, 9]) {
          expect(yield* tagOf(unpackEnvelope(file.slice(0, length)))).toBe("Rejected");
        }
      }),
    ));
});
