import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectToDatabase, local, newJournalId, newUser } from "./local";

/** The SQL itself, over direct connections, so that transactions can be held open. */
describe.skipIf(!local)("push_journal_record", () => {
  let admin: Client;
  let userId: string;
  const open: Client[] = [];

  beforeAll(async () => {
    admin = await connectToDatabase();
    open.push(admin);
    userId = (await newUser()).id;
  });
  afterAll(() => Promise.all(open.map((db) => db.end())));

  /** A connection with the rights of the signed-in user, as the API would open it. */
  async function connect(caller = userId): Promise<Client> {
    const db = await connectToDatabase();
    open.push(db);
    await db.query("select set_config('request.jwt.claims', $1, false)", [
      JSON.stringify({ sub: caller, role: "authenticated" }),
    ]);
    await db.query("set role authenticated");
    return db;
  }
  async function createJournal(db: Client): Promise<string> {
    const journalId = newJournalId();
    await db.query("insert into journals (id, password_slot, recovery_slot) values ($1, '1', '2')", [journalId]);
    return journalId;
  }
  const push = async (db: Client, journalId: string, recordId: string, baseSeq = 0) => {
    const { rows } = await db.query(
      "select push_journal_record($1, $2, $3, 1, 'k', 'bg==', 'Yw==') as reply",
      [journalId, recordId, baseSeq],
    );
    return rows[0].reply;
  };
  const pull = async (db: Client, journalId: string, after: number) => {
    const { rows } = await db.query(
      "select record_id, change::int from journal_records where journal_id = $1 and change > $2 order by change limit 3",
      [journalId, after],
    );
    return rows as { record_id: string; change: number }[];
  };
  const isWaiting = async (db: Client & { processID?: number }) => {
    const { rows } = await admin.query("select wait_event_type from pg_stat_activity where pid = $1", [db.processID]);
    return rows[0]?.wait_event_type === "Lock";
  };

  it("makes a push wait for one that has not committed, so a reader skips neither", async () => {
    const [first, second, reader] = await Promise.all([connect(), connect(), connect()]);
    const journalId = await createJournal(first);
    await first.query("begin");
    await push(first, journalId, "slow");
    const quick = push(second, journalId, "quick");
    await expect.poll(() => isWaiting(second)).toBe(true);
    expect(await pull(reader, journalId, 0)).toEqual([]);
    await first.query("commit");
    await quick;
    expect(await pull(reader, journalId, 0)).toEqual([
      { record_id: "slow", change: 1 },
      { record_id: "quick", change: 2 },
    ]);
  });

  it("takes no number for a push that is rolled back or refused", async () => {
    const db = await connect();
    const journalId = await createJournal(db);
    await db.query("begin");
    await push(db, journalId, "a");
    await db.query("rollback");
    await push(db, journalId, "b");
    expect(await push(db, journalId, "b", 0)).toMatchObject({ accepted: false, current: { seq: 1 } });
    await push(db, journalId, "b", 1);
    expect(await pull(db, journalId, 0)).toEqual([{ record_id: "b", change: 2 }]);
  });

  it("shows every change to a reader that pulls while many connections push", async () => {
    const writers = await Promise.all(Array.from({ length: 8 }, () => connect()));
    const reader = await connect();
    const journalId = await createJournal(reader);
    let running = true;
    const work = Promise.all(
      writers.map(async (db, writer) => {
        for (let index = 0; index < 25; index++) {
          await db.query("begin");
          await push(db, journalId, `${writer}-${index}`);
          await db.query("select pg_sleep(random() * 0.01)");
          await db.query("commit");
        }
      }),
    ).finally(() => (running = false));

    const seen: string[] = [];
    let cursor = 0;
    for (;;) {
      const wasRunning = running;
      const page = await pull(reader, journalId, cursor);
      seen.push(...page.map((row) => row.record_id));
      cursor = page.at(-1)?.change ?? cursor;
      if (page.length === 0 && !wasRunning) break;
    }
    await work;
    expect(seen).toHaveLength(200);
    expect(new Set(seen).size).toBe(200);
  }, 60_000);

  it("accepts one of many pushes of the same version", async () => {
    const writers = await Promise.all(Array.from({ length: 6 }, () => connect()));
    const journalId = await createJournal(writers[0]);
    for (const base of [0, 1]) {
      const replies = await Promise.all(writers.map((db) => push(db, journalId, "r", base)));
      expect(replies.filter((reply) => reply.accepted)).toHaveLength(1);
    }
  });

  it("cannot stop owners from skipping it in their own journal, only from reusing a number", async () => {
    // It runs with the caller's rights, so the caller must hold them.
    const db = await connect();
    const journalId = await createJournal(db);
    await push(db, journalId, "a");
    const reset = await db.query("update journals set last_change = 0 where id = $1", [journalId]);
    expect(reset.rowCount).toBe(1);
    await expect(push(db, journalId, "b")).rejects.toThrow("duplicate key");
  });

  it("does not let anyone write rows under another user's name", async () => {
    const [victim, other] = [await connect(), await connect((await newUser()).id)];
    const journalId = await createJournal(victim);
    await push(victim, journalId, "a");
    await other.query("insert into journals (id, password_slot, recovery_slot) values ($1, '1', '2')", [journalId]);
    await push(other, journalId, "mine");
    const insert = (owner: string) =>
      other.query(
        `insert into journal_records (owner_id, journal_id, record_id, seq, change, v, key_id, nonce, ciphertext)
         values ($1, $2, 'forged', 1, 50, 1, 'k', '', '')`,
        [owner, journalId],
      );
    await expect(insert(userId)).rejects.toThrow("row-level security");
    // The same answer for a user who does not exist.
    await expect(insert(newJournalId())).rejects.toThrow("row-level security");
    const forge = "insert into journals (owner_id, id, password_slot, recovery_slot) values ($1, $2, '1', '2')";
    await expect(other.query(forge, [userId, newJournalId()])).rejects.toThrow("permission denied");
    await expect(other.query("update journal_records set owner_id = $1", [userId])).rejects.toThrow("permission denied");
    const changed = await other.query("update journal_records set ciphertext = '' where owner_id = $1", [userId]);
    expect(changed.rowCount).toBe(0);
    expect(await pull(victim, journalId, 0)).toEqual([{ record_id: "a", change: 1 }]);
  });

  it("refuses an envelope that no device could read back", async () => {
    const db = await connect();
    const journalId = await createJournal(db);
    const store = (v: string, keyId: string, nonce: string, ciphertext: string) =>
      db.query("select push_journal_record($1, 'r', 0, $2, $3, $4, $5)", [journalId, v, keyId, nonce, ciphertext]);
    for (const [v, keyId, nonce, ciphertext] of [
      ["0", "k", "", ""],
      ["9007199254740992", "k", "", ""],
      ["1", "", "", ""],
      ["1", "k", "?", ""],
      ["1", "k", "", "abc"],
      ["1", "k", "", "ab=c"],
    ]) {
      await expect(store(v, keyId, nonce, ciphertext)).rejects.toThrow("check constraint");
    }
    await store("9007199254740991", "k", "bg==", "+/8=");
  });

  it("grants no more than the app needs, and never the right to delete", async () => {
    const { rows } = await admin.query(`
      select r.role, t.name, p.privilege
      from unnest(array['anon', 'authenticated']) r(role),
        unnest(array['journals', 'journal_records']) t(name),
        unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN']) p(privilege)
      where has_table_privilege(r.role, 'public.' || t.name, p.privilege)
      order by 1, 2, 3`);
    expect(rows.map((row) => `${row.role} ${row.name} ${row.privilege}`)).toEqual([
      "authenticated journal_records INSERT",
      "authenticated journal_records SELECT",
      "authenticated journals SELECT",
    ]);

    const columns = await admin.query(`
      select table_name || '.' || column_name || ' ' || privilege_type as grant
      from information_schema.column_privileges
      where table_name in ('journals', 'journal_records')
        and grantee in ('anon', 'authenticated', 'PUBLIC') and privilege_type = 'UPDATE'
      order by 1`);
    expect(columns.rows.map((row) => row.grant)).toEqual([
      "journal_records.change UPDATE",
      "journal_records.ciphertext UPDATE",
      "journal_records.key_id UPDATE",
      "journal_records.nonce UPDATE",
      "journal_records.seq UPDATE",
      "journal_records.v UPDATE",
      "journals.last_change UPDATE",
      "journals.password_slot UPDATE",
      "journals.receipt UPDATE",
      "journals.recovery_slot UPDATE",
    ]);

    const functions = await admin.query(`
      select has_function_privilege('anon', oid, 'EXECUTE') as anon,
        has_function_privilege('authenticated', oid, 'EXECUTE') as authenticated,
        prosecdef, proconfig
      from pg_proc where proname = 'push_journal_record'`);
    expect(functions.rows).toEqual([
      { anon: false, authenticated: true, prosecdef: false, proconfig: ['search_path=""'] },
    ]);

    const secured = await admin.query(`
      select relname, relrowsecurity from pg_class
      where relname in ('journals', 'journal_records') order by 1`);
    expect(secured.rows.every((row) => row.relrowsecurity)).toBe(true);
    const policies = await admin.query(`
      select cmd from pg_policies
      where tablename in ('journals', 'journal_records')
        or (tablename = 'objects' and policyname like 'journal_blobs%')
      group by 1 order by 1`);
    expect(policies.rows.map((row) => row.cmd)).toEqual(["INSERT", "SELECT", "UPDATE"]);
  });
});
