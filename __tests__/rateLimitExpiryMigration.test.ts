import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  postgresSkipReason,
  startPostgres,
  type PostgresSession,
} from "./helpers/postgres";
import { postgresPoll } from "./helpers/postgresPoll";

const skipReason = postgresSkipReason();

const MIGRATION_PATH = join(
  process.cwd(),
  "supabase/migrations/20260806145644_0070_rate_limit_expiry.sql",
);

let session: PostgresSession | null = null;

beforeAll(async () => {
  if (skipReason) return;
  session = await startPostgres({
    label: "rate-limit-expiry-0125",
    database: "pubmax_rate_limit_expiry",
  });
  // The pre-0070 shape the migration is applied over.
  session.sql(`
    create role anon noinherit;
    create role authenticated noinherit;
    create role service_role noinherit;

    create table public.rate_limits (
      key text primary key,
      hits timestamptz[] not null default '{}',
      updated_at timestamptz not null default now()
    );

    create table public.round_spends (
      id uuid primary key,
      items jsonb not null default '[]'::jsonb,
      promotion_actor text
    );

    create table public.round_price_line_charges (
      spend_id uuid not null references public.round_spends(id) on delete cascade,
      line_index integer not null,
      actor text not null,
      primary key (spend_id, line_index)
    );
  `);
  session.applyFile(MIGRATION_PATH);
}, 180_000);

beforeEach(() => {
  session?.sql("truncate public.round_price_line_charges, public.round_spends, public.rate_limits");
});

afterAll(async () => {
  await session?.stop();
});

function requireSession(): PostgresSession {
  if (!session) throw new Error("PostgreSQL expiry session did not start.");
  return session;
}

function seedExpiredAndFreshRows(): void {
  requireSession().sql(`
    insert into public.rate_limits (key, expires_at) values
      ('expired', now() - interval '1 minute'),
      ('fresh', now() + interval '1 hour');
  `);
}

function storedKeys(): string[] {
  const output = requireSession().sql(
    "select key from public.rate_limits order by key",
  );
  return output ? output.split("\n") : [];
}

describe.skipIf(skipReason !== null)("durable rate-limit expiry migration", () => {
  it.each([
    ["check", "select public.check_rate_limit('expired', 1, 60000)", "f", "0"],
    ["round", `select public.charge_round_price_line(
      'profile:test', 'expired', 1, 0, '11111111-1111-4111-8111-111111111111', 60000)`, "charged", "1"],
  ])("keeps the %s bucket accounted for when cleanup interleaves with acquisition", async (_kind, query, verdict, receipts) => {
    const db = requireSession();
    db.applyFile(join(process.cwd(), "supabase/migrations/20261017090000_0181_rate_limit_refusals_uncharged.sql"));
    db.applyFile(join(process.cwd(), "supabase/migrations/20261202100000_0291_rate_limit_independent_cleanup.sql"));
    db.sql(`insert into public.rate_limits (key, hits, expires_at)
      values ('expired', array[now() - interval '2 minutes'], now() - interval '1 minute');
      insert into public.round_spends (id, items, promotion_actor) values
      ('11111111-1111-4111-8111-111111111111', '[{"promotionStatus":"pending"},{"promotionStatus":"pending"}]', 'profile:test');
      create function public.pause_bucket_acquisition() returns trigger language plpgsql as $$
      begin
        perform pg_advisory_xact_lock(291);
        return null;
      end;
      $$;
      create trigger pause_bucket_acquisition after insert on public.rate_limits
      for each statement execute function public.pause_bucket_acquisition()`);
    const holder = spawn(db.psql, [...db.databaseArgs, "-X", "-qAt"], { stdio: "pipe" });
    const closed = once(holder, "exit");
    holder.stdin.write("select pg_advisory_lock(291);\n");
    let writer: Promise<{ ok: boolean; value: string }> | undefined;
    try {
      await postgresPoll(() => db.sql(`select count(*) from pg_locks
        where locktype = 'advisory' and objid = 291 and granted`)).toBe("1");
      writer = db.sqlAsync(query).then(
        value => ({ ok: true, value }),
        error => ({ ok: false, value: String(error) }),
      );
      await postgresPoll(() => db.sql(`select count(*) from pg_locks
        where locktype = 'advisory' and objid = 291 and not granted`)).toBe("1");
      expect(db.sql("select public.prune_expired_rate_limits()")).toBe("0");
      holder.stdin.end("select pg_advisory_unlock(291);\n");
      await closed;
      expect(await writer).toEqual({ ok: true, value: verdict });
      expect(db.sql("select cardinality(hits) from public.rate_limits where key = 'expired'")).toBe("1");
      expect(db.sql("select count(*) from public.round_price_line_charges")).toBe(receipts);
      expect(db.sql("select public.prune_expired_rate_limits()")).toBe("0");
      expect(db.sql("select public.check_rate_limit('expired', 1, 60000)")).toBe("t");
      expect(db.sql(`select public.charge_round_price_line(
        'profile:test', 'expired', 1, 1, '11111111-1111-4111-8111-111111111111', 60000)`)).toBe("limited");
      expect(db.sql("select cardinality(hits) from public.rate_limits where key = 'expired'")).toBe("1");
      expect(db.sql("select count(*) from public.round_price_line_charges")).toBe(receipts);
    } finally {
      if (!holder.stdin.writableEnded) holder.stdin.end();
      await closed;
      await writer;
      db.sql(`drop trigger pause_bucket_acquisition on public.rate_limits;
        drop function public.pause_bucket_acquisition()`);
      db.applyFile(MIGRATION_PATH);
    }
  });

  it("does not wait for an unrelated expired row locked by another transaction", async () => {
    const db = requireSession();
    db.applyFile(join(process.cwd(), "supabase/migrations/20261017090000_0181_rate_limit_refusals_uncharged.sql"));
    db.applyFile(join(process.cwd(), "supabase/migrations/20261202100000_0291_rate_limit_independent_cleanup.sql"));
    seedExpiredAndFreshRows();
    db.sql(`insert into public.round_spends (id, items, promotion_actor) values
      ('11111111-1111-4111-8111-111111111111', '[{"promotionStatus":"pending"},{"promotionStatus":"pending"}]', 'profile:test')`);
    const holder = spawn(db.psql, [...db.databaseArgs, "-X", "-qAt"], { stdio: "pipe" });
    let output = "";
    const ready = new Promise<void>((resolve, reject) => {
      holder.stdout.setEncoding("utf8");
      holder.stdout.on("data", chunk => { output += chunk; if (output.includes("locked")) resolve(); });
      holder.on("error", reject);
      holder.on("exit", code => reject(new Error(`Lock holder exited: ${code}`)));
    });
    holder.stdin.write("begin; delete from public.rate_limits where key = 'expired'; select 'locked';\n");
    await ready;
    try {
      const result = await db.attempt("set lock_timeout = '300ms'; select public.check_rate_limit('unrelated', 10, 60000)");
      expect(result.ok, result.said).toBe(true);
      const round = await db.attempt(`set lock_timeout = '300ms'; select public.charge_round_price_line(
        'profile:test', 'round-unrelated', 1, 0, '11111111-1111-4111-8111-111111111111', 60000)`);
      expect(round.ok, round.said).toBe(true);
      expect(db.sql(`select public.charge_round_price_line(
        'profile:test', 'round-unrelated', 1, 1, '11111111-1111-4111-8111-111111111111', 60000)`)).toBe("limited");
      expect(db.sql("select count(*) from public.round_price_line_charges")).toBe("1");
      expect(db.sql("select cardinality(hits) from public.rate_limits where key = 'round-unrelated'")).toBe("1");
      expect(db.sql("select public.prune_expired_rate_limits()")).toBe("0");
    } finally {
      holder.stdin.end("rollback;\n");
      await once(holder, "exit");
      db.applyFile(MIGRATION_PATH);
    }
  });

  it("bounds cleanup, preserves active rows, and restores the old behaviour on rollback", async () => {
    const db = requireSession();
    db.applyFile(join(process.cwd(), "supabase/migrations/20261017090000_0181_rate_limit_refusals_uncharged.sql"));
    db.applyFile(join(process.cwd(), "supabase/migrations/20261202100000_0291_rate_limit_independent_cleanup.sql"));
    try {
      db.sql(`insert into public.rate_limits (key, expires_at)
        select 'expired-' || n, now() - interval '1 minute' from generate_series(1, 1001) n;
        insert into public.rate_limits (key, expires_at) values ('active', now() + interval '1 hour')`);
      expect(db.sql("select public.prune_expired_rate_limits()")).toBe("1000");
      expect(db.sql("select public.prune_expired_rate_limits()")).toBe("1");
      expect(storedKeys()).toEqual(["active"]);
      db.sql(`insert into public.rate_limits (key, hits, expires_at)
        values ('aged', array[now() - interval '2 minutes'], now() - interval '1 minute')`);
      expect(db.sql("select public.check_rate_limit('aged', 1, 60000)")).toBe("f");
      expect(db.sql("select public.check_rate_limit('aged', 1, 60000)")).toBe("t");
      expect(db.sql("select cardinality(hits) from public.rate_limits where key = 'aged'")).toBe("1");
      expect(db.sql("select has_function_privilege('anon', 'public.prune_expired_rate_limits()', 'execute')")).toBe("f");
      expect(db.sql("select has_function_privilege('service_role', 'public.prune_expired_rate_limits()', 'execute')")).toBe("t");
      const verdicts = await db.concurrentResults(Array(12).fill("select public.check_rate_limit('same-key', 2, 60000)"));
      expect(verdicts.filter(v => v === "f")).toHaveLength(2);
      expect(verdicts.filter(v => v === "t")).toHaveLength(10);
      expect(db.sql("select cardinality(hits) from public.rate_limits where key = 'same-key'")).toBe("2");
      db.applyFile(join(process.cwd(), "supabase/migrations/rollback/20261202100000_0291_rate_limit_independent_cleanup_rollback.sql"));
      db.sql("insert into public.rate_limits (key, expires_at) values ('expired', now() - interval '1 minute')");
      db.sql("select public.check_rate_limit('after-rollback', 10, 60000)");
      expect(db.sql("select count(*) from public.rate_limits where key = 'expired'")).toBe("0");
    } finally {
      db.applyFile(MIGRATION_PATH);
    }
  });

  it("deletes an expired row and preserves a fresh row", () => {
    seedExpiredAndFreshRows();

    expect(requireSession().sql("select public.prune_expired_rate_limits()"))
      .toBe("1");
    expect(storedKeys()).toEqual(["fresh"]);
  });

  it("prunes expired rows when check_rate_limit records a hit", () => {
    seedExpiredAndFreshRows();

    expect(requireSession().sql(
      "select public.check_rate_limit('check-writer', 10, 60000)",
    )).toBe("f");
    expect(storedKeys()).toEqual(["check-writer", "fresh"]);
  });

  it("prunes expired rows when charge_round_price_line records a hit", () => {
    seedExpiredAndFreshRows();
    requireSession().sql(`
      insert into public.round_spends (id, items, promotion_actor)
      values (
        '11111111-1111-4111-8111-111111111111',
        '[{"promotionStatus":"pending"}]'::jsonb,
        'profile:test'
      );
    `);

    expect(requireSession().sql(`
      select public.charge_round_price_line(
        'profile:test',
        'round-writer',
        10,
        0,
        '11111111-1111-4111-8111-111111111111',
        60000
      )
    `)).toBe("charged");
    expect(storedKeys()).toEqual(["fresh", "round-writer"]);
  });
});
