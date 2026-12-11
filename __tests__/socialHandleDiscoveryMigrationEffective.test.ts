import { readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asBrowserRole, asServiceRole, postgresSkipReason, startPostgres, type PostgresSession } from "./helpers/postgres";

const directory = join(process.cwd(), "supabase/migrations");
const filename = "20261210010100_0314_social_handle_discovery.sql";
const rollback = join(directory, "rollback", "20261210010100_0314_social_handle_discovery_rollback.sql");
const owner = "03140000-0000-4000-8000-000000000001";
const discoverable = (username: string) => `select discoverable from public.external_social_accounts where username='${username}'`;

describe.skipIf(postgresSkipReason())("0314 social handle discovery consent and rollback", () => {
  let pg: PostgresSession;
  const service = (sql: string) => pg.sql(asServiceRole(sql));
  beforeAll(async () => {
    pg = await startPostgres({ label: "social-handle-discovery-0314" });
    pg.applyFile(join(process.cwd(), "scripts/rls/session-fixture.sql"));
    for (const file of readdirSync(directory).filter((name) => name.endsWith(".sql") && name < filename).sort()) {
      pg.applyFile(join(directory, file));
    }
  }, 180_000);
  afterAll(async () => pg?.stop());

  it("adds consent that defaults off for existing and new links", () => {
    pg.sql(`insert into auth.users(id) values('${owner}');
      insert into public.external_social_accounts(owner_id,provider,mode,account_kind,username)
        values('${owner}','instagram','manual','personal','night.owl')`);
    pg.applyFile(join(directory, filename));
    expect(pg.sql(discoverable("night.owl"))).toBe("f");
    service(`insert into public.external_social_accounts(owner_id,provider,mode,account_kind,username)
      values('${owner}','x','manual','personal','early.bird')`);
    expect(pg.sql(discoverable("early.bird"))).toBe("f");
    expect(pg.sql("select to_regclass('public.external_social_accounts_discoverable_username_idx') is not null")).toBe("t");
  });

  it("keeps consent across unrelated updates and resets it when the username changes", () => {
    service(`update public.external_social_accounts set discoverable=true where username='night.owl'`);
    service(`update public.external_social_accounts set profile_url='https://instagram.com/night.owl/' where username='night.owl'`);
    expect(pg.sql(discoverable("night.owl"))).toBe("t");
    service(`update public.external_social_accounts set username='other.owl' where username='night.owl'`);
    expect(pg.sql(discoverable("other.owl"))).toBe("f");
    service(`update public.external_social_accounts set username='night.owl', discoverable=true where username='other.owl'`);
    expect(pg.sql(discoverable("night.owl"))).toBe("f");
  });

  it("keeps the table and the trigger function closed to browser roles", () => {
    for (const role of ["anon", "authenticated"] as const) {
      expect(pg.sql(`select has_table_privilege('${role}','public.external_social_accounts','SELECT,UPDATE')`)).toBe("f");
      expect(pg.sql(`select has_function_privilege('${role}','pubmax_private.reset_social_handle_discovery()','EXECUTE')`)).toBe("f");
      expect(pg.expectRefusal(asBrowserRole(role, role === "anon" ? null : owner, "select owner_id from public.external_social_accounts where discoverable"))).toMatch(/permission denied/i);
    }
  });

  it("rolls back consent objects while keeping links, then reapplies with consent off", () => {
    service(`update public.external_social_accounts set discoverable=true where username='early.bird'`);
    pg.applyFile(rollback);
    expect(pg.sql("select count(*) from information_schema.columns where table_schema='public' and table_name='external_social_accounts' and column_name='discoverable'")).toBe("0");
    expect(pg.sql("select to_regprocedure('pubmax_private.reset_social_handle_discovery()') is null and to_regclass('public.external_social_accounts_discoverable_username_idx') is null")).toBe("t");
    expect(pg.sql("select count(*) from pg_trigger where tgname='reset_social_handle_discovery'")).toBe("0");
    expect(pg.sql(`select count(*) from public.external_social_accounts where owner_id='${owner}'`)).toBe("2");
    pg.applyFile(join(directory, filename));
    expect(pg.sql(discoverable("early.bird"))).toBe("f");
  });
});
