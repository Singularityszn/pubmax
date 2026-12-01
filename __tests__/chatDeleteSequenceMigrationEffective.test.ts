import { spawn } from "node:child_process";
import { once } from "node:events";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asServiceRole, startPostgres, type PostgresSession } from "./helpers/postgres";

const root = process.cwd();
const migrations = join(root, "supabase/migrations");
const forward = "20261125220000_0277_chat_delete_sequence.sql";
const chat = "11111111-1111-4111-8111-111111111111";
const first = "22222222-2222-4222-8222-222222222222";
const later = "33333333-3333-4333-8333-333333333333";
let db: PostgresSession;

beforeAll(async () => {
  db = await startPostgres({ label: "chat-delete-sequence", database: "chat_delete_sequence" });
  db.applyFile(join(root, "scripts/rls/session-fixture.sql"));
  for (const name of readdirSync(migrations).filter(n => n.endsWith(".sql") && n < forward).sort()) {
    db.applyFile(join(migrations, name));
  }
  db.sql(`insert into public.conversations (id, handle_a, handle_b) values ('${chat}', 'ken', 'sam');
    insert into public.messages (id, conversation_id, sender_handle, body, created_at)
      values ('44444444-4444-4444-8444-444444444444', '${chat}', 'ken', 'old', '2025-01-01');
    insert into public.conversation_deletions (conversation_id, handle, deleted_at)
      values ('${chat}', 'sam', '2025-01-02');`);
}, 240_000);
afterAll(async () => { await db?.stop(); });

describe("chat deletion sequence", () => {
  it("orders a late commit after the visible message and preserves it through deletion", async () => {
    db.applyFile(join(migrations, forward));
    expect(db.sql(`select m.visibility_sequence <= d.deleted_sequence from public.messages m join public.conversation_deletions d on d.conversation_id = m.conversation_id where d.handle = 'sam';`)).toBe("t");
    expect((await db.attempt(asServiceRole(`select public.delete_conversation_for_viewer('${chat}', 'ken', now());`))).ok).toBe(false);
    const connection = spawn(db.psql, [...db.databaseArgs, "-qAt"], { stdio: ["pipe", "pipe", "pipe"] });
    let output = "";
    let errors = "";
    connection.stderr.setEncoding("utf8");
    connection.stderr.on("data", chunk => { errors += chunk; });
    connection.stdout.setEncoding("utf8");
    const ready = new Promise<void>((resolve, reject) => {
      connection.stdout.on("data", chunk => { output += chunk; if (output.includes("ready")) resolve(); });
      connection.on("error", reject);
      connection.on("exit", code => { if (code) reject(new Error(errors)); });
    });
    connection.stdin.write(`begin; insert into public.messages (id, conversation_id, sender_handle, body, created_at) values ('${first}', '${chat}', 'sam', 'seen', '2026-01-02'); select 'ready';\n`);
    await ready;
    try {
      const blocked = await db.attempt(`set lock_timeout = '200ms'; insert into public.messages (id, conversation_id, sender_handle, body, created_at) values ('${later}', '${chat}', 'ken', 'late', '2026-01-01');`);
      expect(blocked.ok).toBe(false);
      expect(blocked.said).toMatch(/lock timeout/);
    } finally {
      connection.stdin.end("commit;\n");
      await once(connection, "exit");
    }
    db.sql(asServiceRole(`select public.record_conversation_message_page('${chat}', 'ken', '44444444-4444-4444-8444-444444444444', '${first}');`));
    db.sql(asServiceRole(`select public.delete_conversation_through_message('${chat}', 'ken', '${first}');`));
    db.sql(`insert into public.messages (id, conversation_id, sender_handle, body, created_at) values ('${later}', '${chat}', 'ken', 'late', '2026-01-01');`);
    expect(db.sql(`select body from public.messages m join public.conversation_deletions d on d.conversation_id = m.conversation_id where d.handle = 'ken' and m.visibility_sequence > d.deleted_sequence;`)).toBe("late");
    expect(db.sql(asServiceRole(`select public.delete_conversation_through_message('${chat}', 'ken', '${first}');`))).toBe("t");
    expect(db.sql(`select count(*) from public.messages m join public.conversation_deletions d on d.conversation_id = m.conversation_id where d.handle = 'ken' and m.visibility_sequence > d.deleted_sequence;`)).toBe("1");
  });

  it("preserves a late commit from a transaction that began before the snapshot", async () => {
    const late = "55555555-5555-4555-8555-555555555555";
    const seen = "66666666-6666-4666-8666-666666666666";
    const connection = spawn(db.psql, [...db.databaseArgs, "-qAt"], { stdio: ["pipe", "pipe", "pipe"] });
    let output = "";
    const ready = new Promise<void>((resolve, reject) => {
      connection.stdout.setEncoding("utf8");
      connection.stdout.on("data", chunk => { output += chunk; if (output.includes("started")) resolve(); });
      connection.on("error", reject);
      connection.on("exit", code => { if (code) reject(new Error(`psql exited ${code}`)); });
    });
    connection.stdin.write("begin; select 'started';\n");
    await ready;
    try {
      db.sql(`insert into public.messages (id, conversation_id, sender_handle, body) values ('${seen}', '${chat}', 'sam', 'seen');`);
      db.sql(asServiceRole(`select public.record_conversation_message_page('${chat}', 'ken', '${later}', '${seen}');`));
      db.sql(asServiceRole(`select public.delete_conversation_through_message('${chat}', 'ken', '${seen}');`));
    } finally {
      connection.stdin.end(`insert into public.messages (id, conversation_id, sender_handle, body, created_at) values ('${late}', '${chat}', 'sam', 'late transaction', transaction_timestamp() - interval '1 minute'); commit;\n`);
      const [code] = await once(connection, "exit");
      expect(code).toBe(0);
    }
    expect(db.sql(`select count(*) from public.messages m join public.conversation_deletions d on d.conversation_id = m.conversation_id where d.handle = 'ken' and m.id = '${late}' and m.visibility_sequence > d.deleted_sequence;`)).toBe("1");
    expect(db.sql(`select late.created_at < seen.created_at from public.messages late, public.messages seen where late.id = '${late}' and seen.id = '${seen}';`)).toBe("t");
  });

  it("rejects unseen prefixes and gaps until every older page was read", async () => {
    const pagedChat = "77777777-7777-4777-8777-777777777777";
    db.sql(`insert into public.conversations (id, handle_a, handle_b) values ('${pagedChat}', 'ken', 'zoe');
      insert into public.messages (id, conversation_id, sender_handle, body)
        select ('88888888-8888-4888-8888-' || lpad(n::text, 12, '0'))::uuid, '${pagedChat}', 'zoe', n::text
        from generate_series(1, 401) as series(n) order by series.n;`);
    const message = (n: number) => `88888888-8888-4888-8888-${String(n).padStart(12, "0")}`;
    const record = (first: number, last: number) => db.sql(asServiceRole(`select public.record_conversation_message_page('${pagedChat}', 'ken', '${message(first)}', '${message(last)}');`));
    const remove = () => db.sql(asServiceRole(`select public.delete_conversation_through_message('${pagedChat}', 'ken', '${message(401)}');`));
    record(202, 401);
    expect(remove()).toBe("f");
    record(1, 1);
    expect(remove()).toBe("f");
    expect(db.sql(`select count(*) from public.conversation_deletions where conversation_id = '${pagedChat}';`)).toBe("0");
    record(2, 201);
    db.sql(`insert into public.messages (conversation_id, sender_handle, body) values ('${pagedChat}', 'zoe', 'unseen after snapshot');`);
    expect(remove()).toBe("t");
    expect(db.sql(`select body from public.messages m join public.conversation_deletions d on d.conversation_id = m.conversation_id where m.conversation_id = '${pagedChat}' and d.handle = 'ken' and m.visibility_sequence > d.deleted_sequence;`)).toBe("unseen after snapshot");
    expect((await db.attempt(asServiceRole(`set local role authenticated; select public.record_conversation_message_page('${pagedChat}', 'ken', '${message(1)}', '${message(401)}');`))).ok).toBe(false);
  });

  it("rolls back its schema", () => {
    db.applyFile(join(migrations, "rollback/20261125220000_0277_chat_delete_sequence_rollback.sql"));
    expect(db.sql("select to_regclass('pubmax_private.message_visibility_counters') is null;")).toBe("t");
  });
});
