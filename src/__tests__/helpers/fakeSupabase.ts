import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  ReplicationCrypto,
  SupabaseNoteRow,
} from "../../storage/rxdb/replication";

export type Row = SupabaseNoteRow;

/** In-memory stand-in for the parts of the Supabase client replication uses. */
export function fakeSupabase(rows: Row[], requests = { count: 0 }) {
  let writes = 0;
  // Like the server's trigger: every write gets a later _modified
  const stamp = () => new Date(Date.UTC(2025, 0, 1) + ++writes).toISOString();
  const from = (table: string) => {
    requests.count++;
    const isNotes = table === "notes";
    let changes: Partial<Row> | null = null;
    let result = (isNotes ? [...rows] : []).sort(
      (a, b) => a._modified.localeCompare(b._modified) || a.date.localeCompare(b.date),
    );
    const keep = (test: (row: Row) => boolean) => {
      result = result.filter(test);
      return query;
    };
    const query = {
      insert: async (row: Row) => {
        if (rows.some((r) => r.date === row.date)) return { error: { code: "23505" } };
        rows.push({ ...row, _modified: stamp() });
        return { error: null };
      },
      update: (row: Partial<Row>) => {
        changes = row;
        return query;
      },
      select: () => query,
      order: () => query,
      eq: (column: keyof Row | "user_id", value: unknown) =>
        keep((r) => column === "user_id" || r[column] === value),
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
      then: (resolve: (value: { data: Row[]; error: null }) => void) => {
        if (changes) for (const row of result) Object.assign(row, changes, { _modified: stamp() });
        resolve({ data: result.map((row) => ({ ...row })), error: null });
      },
    };
    return query;
  };
  const channel = { on: () => channel, subscribe: () => ({ unsubscribe: () => {} }) };
  return { from, channel: () => channel, storage: { from: () => ({}) } } as unknown as SupabaseClient;
}

export function noteRow(day: number, keyId = "known", content = `note ${day}`): Row {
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

let encryptions = 0;

/** Encrypts with the first key and decrypts only rows whose key is in `keys`. */
export function cryptoWith(...keys: string[]): ReplicationCrypto {
  return {
    encrypt: async (payload) => ({
      ok: true,
      value: { ciphertext: btoa(payload.content), nonce: `nonce-${++encryptions}`, keyId: keys[0] },
    }),
    decrypt: async (record) =>
      keys.includes(record.keyId ?? "")
        ? { ok: true, value: { content: atob(record.ciphertext), weather: null } }
        : { ok: false, error: { type: "KeyMissing", message: "no key" } },
  } as ReplicationCrypto;
}
