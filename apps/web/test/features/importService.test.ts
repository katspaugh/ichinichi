import { RecordStore, StoreFull } from "@ichinichi/contracts";
import { parseDay, type Day } from "@ichinichi/core";
import { Journal, layer as journalLayer } from "@ichinichi/journal";
import { FakeCrypto, MemoryBlobStore, MemoryRecordStore } from "@ichinichi/testing";
import type { Report } from "@ichinichi/legacy-import";
import { Context, Effect, Exit, Layer, Redacted, Scope, Stream, SubscriptionRef } from "effect";
import { IDBFactory } from "fake-indexeddb";
import { JSDOM } from "jsdom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ImportEvent, ImportState } from "../../src/features/import/machine";
import { Importer } from "../../src/features/import/service";

const server = { url: "https://old.example.com", publicKey: "public" };
const days = ["01-03-2026", "02-03-2026", "03-03-2026"];
const answer = <A>(request: IDBRequest<A>) =>
  new Promise<A>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const SETTLED = "ichinichi_import_settled_v1";
const kept = new Map<string, string>();
beforeEach(async () => {
  vi.stubGlobal("DOMParser", new JSDOM("").window.DOMParser);
  vi.stubGlobal("indexedDB", new IDBFactory());
  kept.clear();
  vi.stubGlobal("localStorage", {
    get length() {
      return kept.size;
    },
    key: (index: number) => [...kept.keys()][index] ?? null,
    getItem: (name: string) => kept.get(name) ?? null,
    setItem: (name: string, value: string) => void kept.set(name, value),
    removeItem: (name: string) => void kept.delete(name),
  });
  const request = indexedDB.open("rxdb-dexie-ichinichi-local--1--notes", 10);
  request.onupgradeneeded = () => {
    const docs = request.result.createObjectStore("docs", { keyPath: "date" });
    for (const date of days) {
      docs.put({ date, content: `<p>text of ${date}</p>`, updatedAt: "2026-03-05T10:00:00Z" });
    }
  };
  (await answer(request)).close();
});
afterEach(() => vi.unstubAllGlobals());

/** Notes that stay on the device when the app is closed. */
const newStore = () =>
  Effect.runPromise(
    Effect.map(Effect.scoped(Layer.build(MemoryRecordStore.layer)), (built) =>
      Context.get(built, RecordStore),
    ),
  );
type Store = RecordStore["Service"];

/** Starts the app's import, runs `body`, and closes the app, whatever is going on then. */
async function withApp<A>(
  store: Store,
  body: (app: {
    send: (event: ImportEvent) => Promise<void>;
    until: <T extends ImportState["_tag"]>(
      tag: T,
      also?: (state: Extract<ImportState, { _tag: T }>) => boolean,
    ) => Promise<Extract<ImportState, { _tag: T }>>;
    read: (day: string) => Promise<ReadonlyArray<string> | undefined>;
    accounts: Importer["Service"]["accounts"];
  }) => Promise<A>,
): Promise<A> {
  const scope = Effect.runSync(Scope.make());
  const services = await Effect.runPromise(
    Layer.buildWithScope(
      Importer.layer(server).pipe(
        Layer.provideMerge(journalLayer),
        Layer.provideMerge(
          Layer.mergeAll(
            Layer.succeed(RecordStore, store),
            MemoryBlobStore.layer,
            FakeCrypto.layer(),
          ),
        ),
      ),
      scope,
    ),
  );
  const { actor, accounts } = Context.get(services, Importer);
  try {
    return await body({
      accounts,
      send: (event) => Effect.runPromise(actor.send(event)),
      until: (tag, also = () => true) =>
        Effect.runPromise(
          SubscriptionRef.changes(actor.state).pipe(
            Stream.filter(
              (state): state is Extract<ImportState, { _tag: typeof tag }> =>
                state._tag === tag && also(state as Extract<ImportState, { _tag: typeof tag }>),
            ),
            Stream.runHead,
            Effect.flatMap(Effect.fromOption),
          ),
        ),
      read: (day) =>
        Effect.runPromise(Context.get(services, Journal).read(parseDay(day) as Day)).then(
          (note) => note?.blocks,
        ),
    });
  } finally {
    await Effect.runPromise(Scope.close(scope, Exit.void));
  }
}

const importAll: Parameters<typeof withApp<Report>>[1] = async ({ send, until }) => {
  await send({ _tag: "Opened" });
  await until("Choosing");
  await send({ _tag: "ImportAsked" });
  return (await until("Finished")).report;
};
const textsOf = (store: Store) =>
  withApp(store, ({ read }) => Promise.all(days.map((day) => read(day))));
const allTexts = days.map((date) => [`<p>text of ${date}</p>`]);

it("copies once, however often it runs", async () => {
  const store = await newStore();
  expect(await withApp(store, importAll)).toMatchObject({ imported: days, problems: [] });
  expect(await withApp(store, importAll)).toMatchObject({ imported: [], alreadyImported: days });
  expect(await textsOf(store)).toEqual(allTexts);
});

it("goes on where it stopped when the app is closed halfway, and adds nothing twice", async () => {
  const store = await newStore();
  let writes = 0;
  const stuck: Store = {
    ...store,
    writeLocal: (...args) =>
      Effect.suspend(() => (++writes > 1 ? Effect.never : store.writeLocal(...args))),
  };
  kept.set(SETTLED, "1");
  await withApp(stuck, async ({ send, until }) => {
    await send({ _tag: "Opened" });
    await until("Choosing");
    await send({ _tag: "ImportAsked" });
    await until("Importing", ({ progress }) => progress.done === 1);
  });
  expect(await textsOf(store)).toEqual([allTexts[0], undefined, undefined]);
  // So the next start offers it again, also to somebody who had said "Not now" before.
  expect(kept.get(SETTLED)).toBe("0");
  await withApp(store, async ({ send, until }) => {
    await send({ _tag: "Drawn" });
    expect((await until("Choosing")).offer).toBe("Notes");
  });

  const report = await withApp(store, importAll);
  expect(report).toMatchObject({ imported: days.slice(1), alreadyImported: days.slice(0, 1) });
  expect(kept.get(SETTLED)).toBe("1");
  expect(await textsOf(store)).toEqual(allTexts);
});

it("lists what could not be stored, and copies it the next time", async () => {
  const store = await newStore();
  const full: Store = { ...store, writeLocal: () => Effect.fail(new StoreFull()) };
  const report = await withApp(full, importAll);
  expect(report.imported).toEqual([]);
  expect(report.problems).toMatchObject(
    days.map((day) => ({ _tag: "NoteNotSaved", day, error: { _tag: "StoreFull" } })),
  );
  // Not finished, so the next start offers it again.
  expect(kept.get(SETTLED)).toBe("0");
  expect(await withApp(store, importAll)).toMatchObject({ imported: days, problems: [] });
  expect(kept.get(SETTLED)).toBe("1");
});

/** The old server, with one account that has one note. */
function serveOldAccount() {
  const json = (body: unknown, status = 200) => Response.json(body, { status });
  vi.stubGlobal("fetch", async (input: RequestInfo, init?: RequestInit) => {
    const request = new Request(input, init);
    const { pathname, searchParams } = new URL(request.url);
    if (request.method === "GET") {
      const isFirst = pathname === "/rest/v1/notes" && !searchParams.has("date");
      return json(isFirst ? [{ date: "09-03-2026", ciphertext: "AAAA", nonce: "AAAA", key_id: "lost" }] : []);
    }
    if ((await request.json()).password !== "right") {
      return json({ code: 400, error_code: "invalid_credentials", msg: "no" }, 400);
    }
    const user = { id: "u", aud: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "" };
    return json({ access_token: "t", token_type: "bearer", expires_in: 3600, refresh_token: "r", user });
  });
}

it("brings the notes of an old account and of this device once the new account is ready", async () => {
  serveOldAccount();
  const store = await newStore();
  await withApp(store, async ({ accounts, until }) => {
    const signIn = (password: string) =>
      Effect.runPromise(Effect.flip(accounts.signIn("a@example.com", Redacted.make(password))));
    expect((await signIn("wrong"))._tag).toBe("WrongCredentials");
    // Right or wrong, that server has seen it.
    expect(accounts.isKnown(Redacted.make("wrong"))).toBe(true);
    expect(kept.has(SETTLED)).toBe(false);
    await Effect.runPromise(accounts.signIn("a@example.com", Redacted.make("right")));
    expect(accounts.isKnown(Redacted.make("right"))).toBe(true);
    expect(accounts.isKnown(Redacted.make("another"))).toBe(false);
    // Should the page close now, the next start offers it.
    expect(kept.get(SETTLED)).toBe("0");
    expect((await until("Unasked"))._tag).toBe("Unasked");
    await Effect.runPromise(accounts.bring);
    expect(accounts.isKnown(Redacted.make("right"))).toBe(true);
    const { report } = await until("Finished");
    expect(report.imported).toEqual(days);
    // What cannot be read is not passed over in silence.
    expect(report.problems).toMatchObject([{ _tag: "NoteNotRead", date: "09-03-2026", place: "cloud" }]);
    expect(kept.get(SETTLED)).toBe("1");
  });
  expect(await textsOf(store)).toEqual(allTexts);
  expect(JSON.stringify([...kept])).not.toContain("right");
});

it("signs in to the old server by itself, and leaves the old app's session alone", async () => {
  const session = { "sb-old-auth-token": "the old app's session" };
  kept.set("sb-old-auth-token", session["sb-old-auth-token"]);
  const requests: string[] = [];
  const json = (body: unknown, status = 200) => Response.json(body, { status });
  vi.stubGlobal("fetch", async (input: RequestInfo, init?: RequestInit) => {
    const request = new Request(input, init);
    const { origin, pathname } = new URL(request.url);
    requests.push(`${request.method} ${origin}${pathname}`);
    if (request.method === "GET") return json([]);
    if ((await request.json()).password !== "right") {
      return json({ code: 400, error_code: "invalid_credentials", msg: "no" }, 400);
    }
    const user = {
      id: "u",
      aud: "authenticated",
      app_metadata: {},
      user_metadata: {},
      created_at: "",
    };
    return json({
      access_token: "t",
      token_type: "bearer",
      expires_in: 3600,
      refresh_token: "r",
      user,
    });
  });
  const signIn = (password: string): ImportEvent => ({
    _tag: "SignInAsked",
    signIn: { email: "a@example.com", password: Redacted.make(password) },
  });
  await withApp(await newStore(), async ({ send, until }) => {
    await send({ _tag: "Opened" });
    await until("Choosing");
    await send(signIn("wrong"));
    await until("Choosing", ({ problem }) => problem === "WrongSignIn");
    await send(signIn("right"));
    await until("Choosing", ({ cloud }) => cloud !== null);
  });
  const token = `POST ${server.url}/auth/v1/token`;
  expect(requests.filter((request) => !request.startsWith(`GET ${server.url}/`))).toEqual([
    token,
    token,
  ]);
  expect(Object.fromEntries(kept)).toEqual(session);
});
