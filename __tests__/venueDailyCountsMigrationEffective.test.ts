import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { postgresSkipReason, startPostgres, type PostgresSession } from "./helpers/postgres";

const door = vi.hoisted(() => ({ record: (args: Record<string, string>): void => { void args; } }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/pintDrops", () => ({ isLimited: async () => false }));
vi.mock("@/lib/supabase", () => ({
  clientIp: () => "198.51.100.90",
  hashIp: () => "hashed",
  getSupabaseAdmin: () => ({
    rpc: async (name: string, args: Record<string, string>) => {
      expect(name).toBe("record_venue_daily_count");
      door.record(args);
      return { error: null };
    },
  }),
}));

const migration = "20261224120000_0325_venue_daily_counts.sql";
const path = (file: string) => join(process.cwd(), "supabase/migrations", file);
const today = "(now() at time zone 'Europe/London')::date";
const PUB = "venue-xjf3n0";

function count(venueCount: unknown, body: Record<string, unknown> = { analyticsConsent: true }, headers = {}) {
  return new Request("https://example.test/api/events", {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": "Mozilla/5.0 PubmaxxBrowser/18.0", ...headers },
    body: JSON.stringify({ venueCount, ...body }),
  });
}

describe.skipIf(postgresSkipReason())("pub daily counts (0325)", () => {
  let pg: PostgresSession;
  beforeAll(async () => {
    pg = await startPostgres({ label: "venue-daily-counts-0325" });
    pg.applyFile(join(process.cwd(), "scripts/rls/session-fixture.sql"));
    pg.sql("create role posthog_reader; alter default privileges in schema public grant select on tables to posthog_reader");
    pg.applyFile(path(migration));
    door.record = (args) => {
      pg.sql(`set role service_role; select public.record_venue_daily_count('${args.p_venue_id}', '${args.p_signal}')`);
    };
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
  afterAll(async () => pg?.stop());

  it("counts real pubs through the event route, and keeps the pub out of the log and PostHog", async () => {
    const { POST } = await import("@/app/api/events/route");
    const logged = vi.spyOn(console, "log").mockImplementation(() => {});
    const sent = vi.spyOn(globalThis, "fetch");
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN", "phc_test");
    const opened = { venueId: PUB, signal: "opened" };

    vi.stubEnv("VERCEL_ENV", "preview");
    await POST(count(opened));
    expect(pg.sql("select count(*) from public.venue_daily_counts")).toBe("0");

    vi.stubEnv("VERCEL_ENV", "production");
    for (const refused of [
      count(opened, {}),
      count(opened, { analyticsConsent: true }, { dnt: "1" }),
      count(opened, { analyticsConsent: true }, { "user-agent": "Googlebot/2.1" }),
      count({ venueId: "venue-nobody", signal: "opened" }),
      count({ venueId: "venue-uk-n1", signal: "opened" }),
      count({ venueId: PUB, signal: "drank" }),
      count(null),
    ]) expect((await POST(refused)).status).toBe(204);
    expect(pg.sql("select count(*) from public.venue_daily_counts")).toBe("0");

    await POST(count(opened));
    await POST(count(opened));
    await POST(count({ venueId: PUB, signal: "directions" }));
    expect(pg.sql(`select string_agg(venue_id || ':' || signal || ':' || total, ',' order by signal)
      from public.venue_daily_counts where count_day = ${today}`)).toBe(`${PUB}:directions:1,${PUB}:opened:2`);
    expect(logged).not.toHaveBeenCalled();
    expect(sent).not.toHaveBeenCalled();
  });

  it("lets only the service role read or count, prunes old days and rolls back", async () => {
    const record = `select public.record_venue_daily_count('${PUB}', 'opened')`;
    for (const role of ["anon", "authenticated", "posthog_reader"]) {
      expect((await pg.attempt(`set role ${role}; select * from public.venue_daily_counts`)).ok).toBe(false);
      expect((await pg.attempt(`set role ${role}; ${record}`)).ok).toBe(false);
    }
    expect((await pg.attempt(`set role service_role; update public.venue_daily_counts set total = 999`)).ok).toBe(false);
    expect((await pg.attempt(`select public.record_venue_daily_count('${PUB}', 'drank')`)).ok).toBe(false);

    pg.sql(`insert into public.venue_daily_counts values
      ('old', (${today} - interval '26 months')::date, 'opened', 3), ('kept', (${today} - interval '24 months')::date, 'opened', 4)`);
    pg.sql(pg.sql("select command from cron.job where jobname = 'pubmax-prune-venue-daily-counts'"));
    expect(pg.sql("select string_agg(venue_id, ',') from public.venue_daily_counts where venue_id in ('old', 'kept')")).toBe("kept");

    pg.applyFile(path(`rollback/${migration.replace(/\.sql$/, "_rollback.sql")}`));
    expect(pg.sql("select to_regclass('public.venue_daily_counts') is null")).toBe("t");
    expect(pg.sql("select count(*) from cron.job where jobname = 'pubmax-prune-venue-daily-counts'")).toBe("0");
  });
});
