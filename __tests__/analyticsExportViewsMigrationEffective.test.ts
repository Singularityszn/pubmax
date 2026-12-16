import { readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { postgresSkipReason, startPostgres, type PostgresSession } from "./helpers/postgres";

const migration = "20261216130000_0323_analytics_export_views.sql";
const path = (file: string) => join(process.cwd(), "supabase/migrations", file);
const rollback = path(`rollback/${migration.replace(/\.sql$/, "_rollback.sql")}`);
const views = ["account_activity_days", "plans_daily", "pint_drops_daily", "community_prices", "drinks", "pub_heritage"];
const syncedToday = ["public.community_prices", "public.drinks", "public.pub_heritage"];
const baseTables = [
  "public.account_active_days", "public.plans", "public.plan_stops", "public.pint_drops",
  "public.profiles", "auth.users", "pubmax_private.account_activity_start", ...syncedToday,
];
const alice = "03230000-0000-4000-8000-000000000001";
const bob = "03230000-0000-4000-8000-000000000002";
const guest = "03230000-0000-4000-8000-000000000003";
const carol = "03230000-0000-4000-8000-000000000004";
const asReader = (statement: string) => `set role posthog_reader; ${statement}`;
const readableOutsideExport = `select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where c.relkind in ('r', 'p', 'v', 'm', 'f') and n.nspname not in ('pg_catalog', 'information_schema', 'analytics_export')
    and n.nspname not like 'pg\\_%' and has_schema_privilege('posthog_reader', n.oid, 'usage')
    and has_any_column_privilege('posthog_reader', c.oid, 'select')`;

describe.skipIf(postgresSkipReason())("analytics export views migration", () => {
  let pg: PostgresSession;
  beforeAll(async () => {
    pg = await startPostgres({ label: "analytics-export-0323" });
    pg.applyFile(join(process.cwd(), "scripts/rls/session-fixture.sql"));
    for (const file of readdirSync(path(".")).filter((name) => name.endsWith(".sql") && name < migration).sort()) {
      pg.applyFile(path(file));
    }
    // Production already holds this role with a password, table grants, a public default ACL and a membership.
    pg.sql(`create role posthog_reader login inherit password 'set-by-captain';
      grant usage on schema public to posthog_reader;
      grant select on public.plans, ${syncedToday.join(", ")} to posthog_reader;
      grant authenticated to posthog_reader;
      alter default privileges in schema public grant select on tables to posthog_reader`);
    pg.sql(`insert into auth.users(id, created_at, is_anonymous) values
      ('${alice}', '2026-12-01 10:00Z', false), ('${bob}', '2026-12-10 23:30Z', false), ('${guest}', '2026-12-10 09:00Z', true), ('${carol}', '2026-12-10 12:00Z', false)`);
    pg.sql(`insert into public.account_active_days(account_id, active_day, device_type, shell, browser_family) values
      ('${alice}', '2026-12-14', 'phone', 'web', 'safari'), ('${alice}', '2026-12-15', 'phone', 'ios', 'safari'),
      ('${bob}', '2026-12-15', 'desktop', 'web', 'chrome'), ('${guest}', '2026-12-15', 'phone', 'web', 'safari')`);
    pg.sql(`insert into public.plans(id, title, start_time, owner_user_id, created_at, anchor_venue_id) values
      ('03230000-0000-4000-8000-0000000000a1', 'Alice private title', '2026-12-15 19:00Z', '${alice}', '2026-12-15 12:00Z', null),
      ('03230000-0000-4000-8000-0000000000a2', 'Bob private title', '2026-12-15 19:00Z', '${bob}', '2026-12-15 13:00Z', null),
      ('03230000-0000-4000-8000-0000000000a3', 'Manchester night', '2026-12-15 19:00Z', '${bob}', '2026-12-15 14:00Z', null),
      ('03230000-0000-4000-8000-0000000000a4', 'Anchor only', '2026-12-16 19:00Z', null, '2026-12-16 00:30Z', 'venue-uk-n1')`);
    pg.sql(`insert into public.plan_stops(plan_id, venue_id, venue_name, position) values
      ('03230000-0000-4000-8000-0000000000a1', 'the-lamb', 'The Lamb', 0), ('03230000-0000-4000-8000-0000000000a1', 'the-eagle', 'The Eagle', 1),
      ('03230000-0000-4000-8000-0000000000a2', 'the-crown', 'The Crown', 0), ('03230000-0000-4000-8000-0000000000a2', 'the-lion', 'The Lion', 1),
      ('03230000-0000-4000-8000-0000000000a3', 'venue-mcr-abc1', 'Peveril', 0)`);
    pg.sql(`insert into public.pint_drops(venue_id, handle, drink, price_gbp, era, provenance, status, visibility, measure, created_at) values
      ('the-lamb', 'alice', 'Lager', 5.40, 'now', 'contributor', 'visible', 'public', 'pint', '2026-12-15 20:00Z'),
      ('the-lamb', 'bob', 'Lager', 5.95, 'now', 'contributor', 'visible', 'public', 'pint', '2026-12-15 21:00Z'),
      ('venue-mcr-abc1', 'bob', 'Bitter', 3.80, 'now', 'contributor', 'visible', 'public', 'pint', '2026-12-15 21:00Z'),
      ('the-lamb', 'bob', 'Lager', 3.10, 'now', 'contributor', 'visible', 'public', 'half', '2026-12-15 21:00Z'),
      ('the-lamb', 'bob', 'Lager', 9.50, 'now', 'contributor', 'visible', 'public', 'pint', '2026-12-15 22:00Z'),
      ('the-lamb', 'eve', 'Lager', 2.00, 'now', 'contributor', 'hidden', 'public', 'pint', '2026-12-15 22:00Z'),
      ('the-lamb', 'eve', 'Lager', 2.00, 'now', 'contributor', 'visible', 'legacy', 'pint', '2026-12-15 22:00Z')`);
    pg.sql(`insert into public.community_prices(venue_id, drink_category, price_pennies, signal_key, signal_value, actor, contributor_handle,
      submitted_at, moderated_at, moderator_note, reported_at, report_reason, report_count, round_spend_id, round_line_index, hidden_at) values
      ('the-lamb', 'beer', 550, null, null, '${alice}', 'alice', '2026-12-15 20:00Z', '2026-12-15 21:00Z', 'Mod saw alice', '2026-12-15 20:30Z', 'Bob says alice lied', 1, '${bob}', 0, null),
      ('the-lamb', null, null, 'character', 'posh', 'device-bob', 'bob', '2026-12-15 20:05Z', null, null, null, null, 0, null, null, null),
      ('the-eagle', 'beer', 120, null, null, 'device-eve', 'eve', '2026-12-15 20:10Z', null, null, null, null, 0, null, null, '2026-12-15 20:20Z')`);
    pg.sql(`insert into public.drinks(venue_id, category, name, price_gbp, serving_size, source, licence, observed_at) values
      ('the-lamb', 'beer', 'Lager', 5.40, 'pint', 'menu', 'permitted', '2026-12-14 12:00Z')`);
    pg.sql(`insert into public.pub_heritage(venue_key, source, fact, source_ref, retrieved_at) values
      ('the-lamb', 'historic-england', 'Grade II listed', 'HE-1', '2026-12-01 09:00Z')`);
  });
  afterAll(async () => pg?.stop());

  it("exposes only pseudonymous daily rows and locks posthog_reader to them", async () => {
    expect((await pg.attempt(asReader("select count(*) from public.plans"))).ok).toBe(true);
    // Today's sync sees the unhidden price rows through RLS. The view keeps the same rows.
    expect(pg.sql(asReader("select (select count(*) from public.community_prices) || '|' || (select count(*) from public.drinks) || '|' || (select count(*) from public.pub_heritage)"))).toBe("2|1|1");
    pg.applyFile(path(migration));

    const key = pg.sql(`select encode(sha256(convert_to('pubmax-analytics-export-v1:${alice}', 'UTF8')), 'hex')`);
    const keyOf = (id: string) => pg.sql(`select encode(sha256(convert_to('pubmax-analytics-export-v1:${id}', 'UTF8')), 'hex')`);
    // Carol has no recorded day but still counts in her signup cohort.
    expect(pg.sql(asReader("select string_agg(concat_ws('|', account_key, signup_day, coalesce(active_day::text, '-')), ';' order by signup_day, active_day nulls first, account_key) from analytics_export.account_activity_days")))
      .toBe(`${key}|2026-12-01|2026-12-14;${key}|2026-12-01|2026-12-15;${keyOf(carol)}|2026-12-10|-;${keyOf(bob)}|2026-12-10|2026-12-15`);
    expect(pg.sql(asReader("select string_agg(concat_ws('|', created_day, coalesce(city, '-'), stop_count, plans), ';' order by created_day, city) from analytics_export.plans_daily")))
      .toBe("2026-12-15|london|2|2;2026-12-15|manchester|1|1;2026-12-16|uk|0|1");
    expect(pg.sql(asReader("select string_agg(concat_ws('|', drop_day, city, price_band, pint_drops), ';' order by city, price_band) from analytics_export.pint_drops_daily")))
      .toBe("2026-12-15|london|5.00 to 5.99|2;2026-12-15|london|9.00 and over|1;2026-12-15|london|not a pint|1;2026-12-15|manchester|under 4.00|1");

    expect(pg.sql(asReader(`select string_agg(concat_ws('|', venue_id, coalesce(drink_category, '-'), coalesce(price_pennies::text, '-'),
      coalesce(signal_key, '-'), coalesce(signal_value, '-'), submitted_at at time zone 'UTC', coalesce(moderated_at::text, '-'), report_count), ';'
      order by submitted_at) from analytics_export.community_prices`)))
      .toBe("the-lamb|beer|550|-|-|2026-12-15 20:00:00|2026-12-15 21:00:00+00|1;the-lamb|-|-|character|posh|2026-12-15 20:05:00|-|0");
    expect(pg.sql(asReader("select concat_ws('|', venue_id, category, name, price_gbp, serving_size, source, licence) from analytics_export.drinks")))
      .toBe("the-lamb|beer|Lager|5.40|pint|menu|permitted");
    expect(pg.sql(asReader("select concat_ws('|', venue_key, source, fact, source_ref) from analytics_export.pub_heritage")))
      .toBe("the-lamb|historic-england|Grade II listed|HE-1");
    expect(pg.sql(asReader(`select count(*) from analytics_export.community_prices p where p::text ~* 'alice|bob|eve|lied|mod saw|${alice}|${bob}'`))).toBe("0");

    const columns = (view: string) => pg.sql(`select string_agg(column_name, ',' order by ordinal_position)
      from information_schema.columns where table_schema = 'analytics_export' and table_name = '${view}'`);
    expect(Object.fromEntries(views.map((view) => [view, columns(view)]))).toEqual({
      account_activity_days: "account_key,signup_day,active_day",
      plans_daily: "created_day,city,stop_count,plans",
      pint_drops_daily: "drop_day,city,price_band,pint_drops",
      community_prices: "venue_id,drink_category,price_pennies,signal_key,signal_value,submitted_at,moderated_at,reported_at,report_count,corroborated_at,contradicted_at",
      drinks: "id,venue_id,category,name,producer,abv,style,region,serving_size,price_gbp,source,licence,observed_at,created_at",
      pub_heritage: "id,venue_key,source,fact,source_ref,retrieved_at",
    });
    expect(views.map(columns).join(",")).not.toMatch(/actor|handle|email|phone|user|owner|account_id|device|report_reason|note|round_spend|photo|title|(^|,)ip(,|$)/);
    expect(pg.sql(asReader("select count(*) from analytics_export.account_activity_days where account_key like '%0323%'"))).toBe("0");
    expect(pg.sql(`select count(*) || '|' || count(*) filter (where c.relkind = 'v' and c.reloptions @> array['security_barrier=true', 'security_invoker=false'])
      from pg_class c where c.relnamespace = 'analytics_export'::regnamespace`)).toBe("6|6");

    for (const table of baseTables) {
      expect((await pg.attempt(asReader(`select * from ${table} limit 1`))).ok, table).toBe(false);
    }
    expect((await pg.attempt(asReader("select public.account_activity_metrics()"))).ok).toBe(false);
    expect(pg.sql("select pg_has_role('posthog_reader', 'authenticated', 'usage') or pg_has_role('posthog_reader', 'authenticated', 'set')")).toBe("f");
    expect((await pg.attempt(asReader("insert into analytics_export.plans_daily values (current_date, 'london', 1, 1)"))).ok).toBe(false);
    expect(pg.sql(readableOutsideExport)).toBe("0");
    pg.sql("create table public.after_0323 (secret text)");
    expect((await pg.attempt(asReader("select * from public.after_0323"))).ok).toBe(false);
    pg.sql("drop table public.after_0323");
    for (const role of ["anon", "authenticated", "service_role"]) {
      for (const view of views) {
        expect((await pg.attempt(`set role ${role}; select * from analytics_export.${view}`)).ok, `${role} ${view}`).toBe(false);
      }
    }

    expect(pg.sql(`select concat_ws('|', r.rolcanlogin, r.rolinherit, r.rolbypassrls, r.rolsuper, r.rolcreaterole, r.rolcreatedb, r.rolconnlimit,
      array_to_string(r.rolconfig, '+'), a.rolpassword is not null) from pg_roles r join pg_authid a using (oid) where r.rolname = 'posthog_reader'`))
      .toBe("t|f|f|f|f|f|3|statement_timeout=30s+idle_in_transaction_session_timeout=60s+default_transaction_read_only=on|t");
    expect(pg.sql("select count(*) from pg_auth_members where member = 'posthog_reader'::regrole")).toBe("0");
    expect(pg.sql("select count(*) from pg_default_acl d, aclexplode(d.defaclacl) a where a.grantee = 'posthog_reader'::regrole")).toBe("0");

    pg.applyFile(rollback);
    expect(pg.sql("select count(*) from pg_namespace where nspname = 'analytics_export'")).toBe("0");
    expect(pg.sql("select count(*) from pg_roles where rolname = 'posthog_reader'")).toBe("0");
  });

  it("creates the role without a password when it does not exist, and refuses a read it cannot revoke", async () => {
    pg.applyFile(path(migration));
    expect(pg.sql("select concat_ws('|', rolcanlogin, rolinherit, rolpassword is null) from pg_authid where rolname = 'posthog_reader'")).toBe("t|f|t");
    expect(pg.sql(asReader("select count(*) from analytics_export.plans_daily"))).toBe("3");
    pg.applyFile(rollback);

    // A REVOKE leaves a grant made by another grantor. The final check must refuse the whole file.
    pg.sql("create role other_grantor; grant select on public.plans to other_grantor with grant option; create role posthog_reader login");
    pg.sql("set role other_grantor; grant select on public.plans to posthog_reader");
    let said = "";
    try { pg.applyFile(path(migration)); } catch (error) { said = String((error as { stderr?: unknown }).stderr); }
    expect(said).toMatch(/posthog_reader can still read public\.plans/);
    expect(pg.sql("select count(*) from pg_namespace where nspname = 'analytics_export'")).toBe("0");
  });
});
