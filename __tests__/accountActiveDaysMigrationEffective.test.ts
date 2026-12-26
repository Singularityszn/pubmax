import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { postgresSkipReason, startMigratedPostgres, type PostgresSession } from "./helpers/postgres";

const fake = vi.hoisted(() => ({ record: async (args: Record<string, unknown>): Promise<void> => { void args; } }));
vi.mock("@/lib/pintDrops", () => ({ isLimited: async () => false }));
vi.mock("@/lib/supabase", () => ({
  hashActor: () => "hashed-account",
  getSupabaseAdmin: () => ({
    auth: { getUser: async () => ({ data: { user: { id: "03190000-0000-4000-8000-000000000001" } }, error: null }) },
    rpc: async (_name: string, args: Record<string, unknown>) => { await fake.record(args); return { error: null }; },
  }),
}));

const owner = "03190000-0000-4000-8000-000000000001";

describe.skipIf(postgresSkipReason())("account active days", () => {
  let pg: PostgresSession;
  beforeAll(async () => {
    pg = await startMigratedPostgres({ label: "account-active-days" });
    pg.sql("grant usage on schema public to posthog_reader");
    pg.sql(`insert into auth.users(id) values ('${owner}')`);
  });
  afterAll(async () => pg?.stop());

  it("records one private row per UTC day and removes it with the account", async () => {
    const record = `select public.record_account_active_day('${owner}', 'phone', 'web', 'safari')`;
    pg.sql(record);
    pg.sql(record);
    fake.record = async (args) => {
      expect(args).toMatchObject({ p_account_id: owner, p_device_type: "phone", p_shell: "web", p_browser_family: "safari" });
      pg.sql(record);
    };
    vi.stubEnv("VERCEL_ENV", "production");
    const { POST } = await import("@/app/api/identity/handle/current/route");
    const request = () => new Request("https://example.test/api/identity/handle/current", {
      method: "POST", headers: { authorization: "Bearer test-token", "user-agent": "iPhone Safari" },
    });
    expect((await POST(request())).status).toBe(204);
    expect((await POST(request())).status).toBe(204);
    vi.unstubAllEnvs();
    pg.sql("insert into auth.users(id, is_anonymous) values ('03190000-0000-4000-8000-000000000002', true)");
    pg.sql("select public.record_account_active_day('03190000-0000-4000-8000-000000000002', 'phone', 'web', 'safari')");
    expect(pg.sql("select public.account_activity_metrics()->>'daily'")).toBe("1");
    expect(pg.sql("select count(*) || ':' || max(visit_count) from public.account_active_days")).toBe("1:1");
    pg.sql(`insert into public.account_active_days(account_id, active_day, device_type, shell, browser_family) values ('${owner}', (now() at time zone 'UTC')::date - 500, 'phone', 'web', 'safari')`);
    pg.sql(pg.sql("select command from cron.job where jobname = 'pubmax-prune-account-active-days'"));
    expect(pg.sql("select count(*) from public.account_active_days")).toBe("1");
    expect((await pg.attempt("set role anon; select * from public.account_active_days")).ok).toBe(false);
    expect((await pg.attempt("set role authenticated; select * from public.account_active_days")).ok).toBe(false);
    expect((await pg.attempt("set role posthog_reader; select * from public.account_active_days")).ok).toBe(false);
    expect((await pg.attempt("set role posthog_reader; select public.account_activity_metrics()")).ok).toBe(false);
    expect((await pg.attempt(`set role authenticated; ${record}`)).ok).toBe(false);
    pg.sql("grant select on public.account_active_days to anon, authenticated");
    expect(pg.sql("set role anon; select count(*) from public.account_active_days")).toBe("0");
    expect(pg.sql("set role authenticated; select count(*) from public.account_active_days")).toBe("0");
    pg.sql("revoke select on public.account_active_days from anon, authenticated");
    expect((await pg.attempt("set role anon; select public.account_activity_metrics()")).ok).toBe(false);
    pg.sql(`delete from auth.users where id = '${owner}'`);
    expect(pg.sql("select count(*) from public.account_active_days")).toBe("0");
    // Deleting every counted account leaves a count of zero, not an uncounted window.
    expect(pg.sql("select public.account_activity_metrics()->>'daily'")).toBe("0");
    expect(pg.sql("select public.account_activity_metrics()->>'weekly' is null")).toBe("t");
    pg.sql("update pubmax_private.account_activity_start set started_on = started_on - 29");
    expect(pg.sql("select concat_ws(':', m->>'weekly', m->>'returning', m->>'monthly') from public.account_activity_metrics() m")).toBe("0:0:0");
    expect((await pg.attempt("set role service_role; select * from pubmax_private.account_activity_start")).ok).toBe(false);
  });

  it("removes activity before archival while preserving the existing archive", () => {
    pg.sql(`insert into auth.users(id) values ('${owner}')`);
    pg.sql(`insert into public.private_account_identities(user_id, date_of_birth) values ('${owner}', '1990-01-01')`);
    pg.sql(`select public.record_account_active_day('${owner}', 'phone', 'web', 'safari')`);
    pg.sql(`delete from auth.users where id = '${owner}'`);
    expect(pg.sql("select count(*) from public.account_active_days")).toBe("0");
    expect(pg.sql(`select count(*) from public.deleted_account_records where account_user_id = '${owner}' and source_table = 'account_active_days'`)).toBe("0");
    expect(pg.sql(`select count(*) from public.deleted_account_records where account_user_id = '${owner}' and source_table = 'private_account_identities'`)).toBe("1");
    expect(pg.sql(`select string_agg(tgname, ',' order by tgname) from pg_trigger
      where tgrelid = 'auth.users'::regclass and not tgisinternal
        and tgname in ('lock_social_accounts_on_auth_user_delete', 'n_account_activity_before_archive', 'profiles_delete_on_auth_user_delete')`))
      .toBe("lock_social_accounts_on_auth_user_delete,n_account_activity_before_archive,profiles_delete_on_auth_user_delete");
  });
});
