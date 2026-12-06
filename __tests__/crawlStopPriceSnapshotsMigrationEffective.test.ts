import { readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { postgresSkipReason, startPostgres, type PostgresSession } from "./helpers/postgres";

const migrations = join(process.cwd(), "supabase/migrations");
const forward = "20261201180000_0284_crawl_stop_price_snapshots.sql";
const rollback = "20261201180000_0284_crawl_stop_price_snapshots_rollback.sql";
const story = `jsonb_build_object(
  'id', '01000000-0000-4000-8000-000000000001', 'save_key', '01000000-0000-4000-8000-000000000002',
  'title', 'Fixture crawl', 'slug', 'fixture-crawl', 'summary', '', 'visibility', 'public',
  'save_hash', 'fixture', 'created_at', now(), 'updated_at', now())`;
const stop = `jsonb_build_object(
  'id', '01000000-0000-4000-8000-000000000003', 'venue_id', 'venue-fixture', 'position', 0,
  'price_snapshot', '{"priceGbp":4.25,"source":"Fixture menu","observedOn":"2026-01-01","measure":"pint"}'::jsonb)`;
const count = "select count(*) from public.crawl_stories where slug = 'fixture-crawl'";

describe.skipIf(postgresSkipReason() !== null)("crawl stop price snapshots", () => {
  let database: PostgresSession;
  beforeAll(async () => {
    database = await startPostgres({ label: "crawl-stop-prices-0284" });
    database.applyFile(join(process.cwd(), "scripts/rls/session-fixture.sql"));
    for (const name of readdirSync(migrations).filter((name) => name.endsWith(".sql") && name < forward).sort()) {
      database.applyFile(join(migrations, name));
    }
  });

  afterAll(async () => database?.stop());

  it("saves a priced stop atomically, keeps its price on replay and supports rollback", async () => {
    expect(database.sql("select to_regprocedure('public.save_crawl_story_with_prices(jsonb,jsonb)') is null")).toBe("t");
    database.applyFile(join(migrations, forward));
    const save = (item: string) => `select public.save_crawl_story_with_prices(${story}, jsonb_build_array(${item}))`;
    const incomplete = `${stop} #- '{price_snapshot,measure}'`;
    expect((await database.attempt(save(incomplete))).ok).toBe(false);
    expect(database.sql(count)).toBe("0");
    expect((await database.attempt(`set role anon; ${save(stop)}`)).ok).toBe(false);
    expect(database.sql(`set role service_role; ${save(stop)}`)).toBe("fixture-crawl");
    expect(database.sql(save(stop.replace("4.25", "9.99")))).toBe("fixture-crawl");
    expect(database.sql("select price_snapshot->>'priceGbp' from public.crawl_story_stops")).toBe("4.25");
    database.applyFile(join(migrations, "rollback", rollback));
    expect(database.sql(count)).toBe("1");
    expect(database.sql("select to_regprocedure('public.save_crawl_story_with_prices(jsonb,jsonb)') is null")).toBe("t");
  });
});
