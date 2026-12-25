// Migration 0221 proof against a real migrated PostgreSQL cluster.
// The schedule reproduces the exact final-read -> committed close -> insert gap.
// It does not use sleep, a mock database or a source-string oracle.
import { spawn } from "node:child_process";
import { setImmediate } from "node:timers/promises";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { asServiceRole, postgresSkipReason, startMigratedPostgres, type PostgresSession } from "./helpers/postgres";
const skipReason = postgresSkipReason();
const ROUND = "e2040000-0000-4000-8000-000000000001";
let session: PostgresSession | null = null;
function db(): PostgresSession {
  if (!session) throw new Error("Round close race proof has no database session");
  return session;
}
beforeAll(async () => {
  if (skipReason) return;
  session = await startMigratedPostgres({ label: "round-close-race", database: "pubmax_round_close_race" });
  db().sql(`insert into public.rounds(id,code,title,created_by_handle)
    values ('${ROUND}','CLOSEPROOF','Friday','ken')`);
}, 600_000);
afterAll(async () => { await session?.stop(); session = null; });
beforeEach(() => {
  if (skipReason) return;
  db().sql(`delete from public.round_spends where round_id='${ROUND}'; update public.rounds set closed_at=null where id='${ROUND}'`);
});

function insertSpend(ref: string): string {
  return `insert into public.round_spends
    (round_id,client_ref,payer_handle,recorded_by_handle,venue_id,venue_name,total_pence,items,receipt_photo_key)
    values ('${ROUND}','${ref}','ken','ken','venue-1','The Ship',620,'[]'::jsonb,'venue-1/${ref}/receipt.jpg')`;
}

// Keep one real transaction open until the other connection demonstrably waits on its row lock.
async function holdTransaction(statement: string) {
  const child = spawn(db().psql, [...db().databaseArgs, "-X", "-qAt"], { stdio: "pipe" });
  let output = "";
  let errors = "";
  child.stderr.on("data", (chunk) => { errors += String(chunk); });
  const exited = new Promise<void>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => code === 0 ? resolve() : reject(new Error(`Transaction exited ${code}: ${errors}`)));
  });
  // Attach rejection handling before the readiness wait can fail.
  void exited.catch(() => {});
  let timer: ReturnType<typeof setTimeout> | undefined;
  const ready = new Promise<void>((resolve, reject) => {
    child.stdout.on("data", (chunk) => {
      output += String(chunk);
      if (output.split(/\r?\n/).includes("LOCK_HELD")) resolve();
    });
    timer = setTimeout(() => reject(new Error(`Transaction readiness timed out: ${errors}`)), 10_000);
  });
  child.stdin.write(asServiceRole(`begin; set local statement_timeout='5s'; ${statement};`) + "\n\\echo LOCK_HELD\n");
  try {
    await Promise.race([ready, exited.then(() => { throw new Error("Transaction exited before lock barrier"); })]);
  } catch (error) {
    child.stdin.end("rollback;\n\\q\n");
    await exited.catch(() => {});
    throw error;
  } finally { clearTimeout(timer); }
  return async (action: "commit" | "rollback") => {
    if (child.exitCode !== null) { await exited; return; }
    child.stdin.end(`${action};\n\\q\n`);
    await exited;
  };
}

async function waitForBlockedConnection(name: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const blocked = db().sql(`select exists(select 1 from pg_stat_activity
      where application_name='${name}' and wait_event_type='Lock'
      and cardinality(pg_blocking_pids(pid)) > 0)`);
    if (blocked === "t") return;
    await setImmediate();
  }
  throw new Error(`No actual database lock barrier for ${name}`);
}

describe.skipIf(skipReason !== null)("a receipt spend cannot land after its Round closes", () => {
  it("makes an insert wait behind close and refuse after that close commits", async () => {
    const finish = await holdTransaction(`update public.rounds set closed_at=now() where id='${ROUND}'`);
    let insert: ReturnType<PostgresSession["attempt"]> | undefined;
    try {
      insert = db().attempt(asServiceRole(`set application_name='round_insert_wait'; ${insertSpend("after_close")}`));
      await waitForBlockedConnection("round_insert_wait");
      await finish("commit");
      const result = await insert;
      expect(result.ok).toBe(false);
      expect(result.said).toContain("P0221");
      expect(result.said).toContain("round_spend_round_closed");
      expect(db().sql(`select count(*) from public.round_spends where round_id='${ROUND}'`)).toBe("0");
    } finally {
      await finish("rollback");
      await insert;
    }
  });

  it("preserves the unique replay refusal without creating a second bill", async () => {
    db().sql(asServiceRole(insertSpend("replay")));
    for (const closed of [false, true]) {
      if (closed) db().sql(asServiceRole(`update public.rounds set closed_at=now() where id='${ROUND}'`));
      const replay = await db().attempt(asServiceRole(insertSpend("replay")));
      expect(replay.ok).toBe(false);
      expect(replay.said).toContain("23505");
      expect(db().sql(`select count(*) from public.round_spends where round_id='${ROUND}'`)).toBe("1");
    }
  });

  it("keeps browser writes refused and the missing-parent foreign key intact", async () => {
    for (const role of ["anon", "authenticated"]) {
      const result = await db().attempt(`set role ${role}; ${insertSpend("browser")}`);
      expect(result.ok).toBe(false);
      expect(result.said).toContain("42501");
    }
    const missing = await db().attempt(asServiceRole(insertSpend("missing").replace(ROUND, "e2040000-0000-4000-8000-000000000099")));
    expect(missing.ok).toBe(false);
    expect(missing.said).toContain("23503");
  });
});
