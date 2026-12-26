import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAppDatabase, type AppDatabase } from "../../storage/rxdb/database";
import {
  createNotesPullHandler,
  createPullModifier,
  startReplication,
  type ReplicationCrypto,
  type SupabaseNoteRow,
} from "../../storage/rxdb/replication";

type Row = SupabaseNoteRow;

/** In-memory stand-in for the parts of the Supabase client replication uses. */
function fakeSupabase(rows: Row[], requests = { count: 0 }) {
  const from = () => {
    requests.count++;
    let result = [...rows].sort(
      (a, b) => a._modified.localeCompare(b._modified) || a.date.localeCompare(b.date),
    );
    const keep = (test: (row: Row) => boolean) => {
      result = result.filter(test);
      return query;
    };
    const query = {
      select: () => query,
      order: () => query,
      eq: (column: keyof Row, value: unknown) => keep((r) => r[column] === value),
      in: (column: keyof Row, values: unknown[]) => keep((r) => values.includes(r[column])),
      or: (expression: string) => {
        const [, modified, date] = /^_modified\.gt\.(.+?),and\(.*date\.gt\.(.+)\)$/.exec(expression)!;
        return keep((r) => r._modified > modified || (r._modified === modified && r.date > date));
      },
      limit: (count: number) => {
        result = result.slice(0, count);
        return query;
      },
      range: (first: number, last: number) => {
        result = result.slice(first, last + 1);
        return query;
      },
      then: (resolve: (value: { data: Row[]; error: null }) => void) =>
        resolve({ data: result, error: null }),
    };
    return query;
  };
  const channel = { on: () => channel, subscribe: () => ({ unsubscribe: () => {} }) };
  return { from, channel: () => channel } as unknown as SupabaseClient;
}

function noteRow(day: number, keyId = "known", content = `note ${day}`): Row {
  const date = `${String(day).padStart(2, "0")}-01-2024`;
  const time = new Date(Date.UTC(2024, 0, day)).toISOString();
  return {
    date,
    key_id: keyId,
    ciphertext: btoa(content),
    nonce: "n",
    updated_at: time,
    _modified: time,
    _deleted: false,
  };
}

/** Decrypts only rows whose key is in `keys`, as a device keyring does. */
function cryptoWith(...keys: string[]): ReplicationCrypto {
  return {
    encrypt: async () => ({ ok: false, error: { type: "EncryptFailed", message: "unused" } }),
    decrypt: async (record) =>
      keys.includes(record.keyId ?? "")
        ? { ok: true, value: { content: atob(record.ciphertext), weather: null } }
        : { ok: false, error: { type: "KeyMissing", message: "no key" } },
  } as ReplicationCrypto;
}

describe("notes skipped because their key was missing", () => {
  let db: AppDatabase;
  beforeEach(async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    db = await createAppDatabase(`skipped-${Math.random()}`, { memory: true });
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await db.close();
  });

  async function syncOnce(rows: Row[], crypto: ReplicationCrypto) {
    const handle = startReplication(db, fakeSupabase(rows), crypto, "user-1");
    await handle.notes.awaitInitialReplication();
    await handle.notes.awaitInSync();
    handle.cancel();
    await handle.notes.cancel();
    const docs = await db.notes.find().exec();
    return Object.fromEntries(docs.map((d) => [d.date, d.content]));
  }

  it("arrive once the key is available, although the checkpoint has moved on", async () => {
    const rows = [noteRow(1), noteRow(2, "other-device"), noteRow(3)];
    expect(Object.keys(await syncOnce(rows, cryptoWith("known")))).toEqual(["01-01-2024", "03-01-2024"]);

    const notes = await syncOnce(rows, cryptoWith("known", "other-device"));
    expect(notes["02-01-2024"]).toBe("note 2");
  });

  it("replace an older local version once the key is available", async () => {
    await syncOnce([noteRow(1), noteRow(2)], cryptoWith("known"));
    const edited = noteRow(4, "other-device", "edited elsewhere");
    const rows = [noteRow(1), { ...edited, date: "02-01-2024" }, noteRow(5)];
    expect((await syncOnce(rows, cryptoWith("known")))["02-01-2024"]).toBe("note 2");

    const notes = await syncOnce(rows, cryptoWith("known", "other-device"));
    expect(notes["02-01-2024"]).toBe("edited elsewhere");
  });
});

describe("createNotesPullHandler paging", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reaches newer notes behind a full page it cannot decrypt", async () => {
    const rows = [noteRow(1, "other"), noteRow(2, "other"), noteRow(3)];
    const handler = createNotesPullHandler(
      fakeSupabase(rows),
      createPullModifier(cryptoWith("known")),
      async () => new Map(),
    );
    const result = await handler(undefined, 2);
    expect(result.documents.map((d) => d.date)).toEqual(["03-01-2024"]);
  });

  it("retries an unreadable note on later pulls without listing all dates again", async () => {
    const keys = ["known"];
    const requests = { count: 0 };
    const handler = createNotesPullHandler(
      fakeSupabase([noteRow(1), noteRow(2, "late")], requests),
      createPullModifier({ ...cryptoWith(), decrypt: (record) => cryptoWith(...keys).decrypt(record) }),
      async () => new Map(),
    );
    const first = await handler(undefined, 100);
    expect(first.documents.map((d) => d.date)).toEqual(["01-01-2024"]);

    requests.count = 0;
    expect((await handler(first.checkpoint, 100)).documents).toEqual([]);
    expect(requests.count).toBe(2); // the regular page and the unreadable note
    expect(console.error).toHaveBeenCalledTimes(1);

    keys.push("late");
    const recovered = await handler(first.checkpoint, 100);
    expect(recovered.documents.map((d) => d.content)).toEqual(["note 2"]);

    requests.count = 0;
    await handler(first.checkpoint, 100);
    expect(requests.count).toBe(1);
  });

  it("keeps text written locally while the server's note was unreadable", async () => {
    const keys: string[] = [];
    const local = new Map<string, string>();
    const handler = createNotesPullHandler(
      fakeSupabase([noteRow(1, "late")]),
      createPullModifier({ ...cryptoWith(), decrypt: (record) => cryptoWith(...keys).decrypt(record) }),
      async () => local,
    );
    const first = await handler(undefined, 100);

    local.set("01-01-2024", "2024-02-01T00:00:00.000Z");
    keys.push("late");
    expect((await handler(first.checkpoint, 100)).documents).toEqual([]);
  });

  it("does not replace a local note that is newer than the server's", async () => {
    const rows = [noteRow(1)];
    const handler = createNotesPullHandler(
      fakeSupabase(rows),
      createPullModifier(cryptoWith("known")),
      async () => new Map([["01-01-2024", "2024-02-01T00:00:00.000Z"]]),
    );
    const upToDate = { id: "01-01-2024", modified: rows[0]._modified };
    const result = await handler(upToDate, 100);
    expect(result.documents).toEqual([]);
    expect(result.checkpoint).toEqual(upToDate);
  });
});
