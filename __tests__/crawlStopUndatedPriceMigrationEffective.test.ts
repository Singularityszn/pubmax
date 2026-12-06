import { readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { postgresSkipReason, startPostgres, type PostgresSession } from "./helpers/postgres";

const migrations = join(process.cwd(), "supabase/migrations");
const forward = "20261206120000_0308_crawl_stop_undated_price.sql";
const rollback = "20261206120000_0308_crawl_stop_undated_price_rollback.sql";
const story = `jsonb_build_object(
  'id', '01000000-0000-4000-8000-000000000011', 'save_key', '01000000-0000-4000-8000-000000000012',
  'title', 'Undated crawl', 'slug', 'undated-crawl', 'summary', '', 'visibility', 'public',
  'save_hash', 'undated', 'created_at', now(), 'updated_at', now())`;
const stop = (id: string, snapshot: string) => `jsonb_build_object(
  'id', '${id}', 'venue_id', 'venue-fixture', 'position', 0, 'price_snapshot', '${snapshot}'::jsonb)`;
const undated = stop("01000000-0000-4000-8000-000000000013", '{"priceGbp":4.5,"source":"Fixture menu","observedOn":null,"measure":"pint"}');
const save = (item: string) => `select public.save_crawl_story_with_prices(${story}, jsonb_build_array(${item}))`;
const count = "select count(*) from public.crawl_stories where slug = 'undated-crawl'";

describe.skipIf(postgresSkipReason() !== null)("crawl stop undated price snapshots (0308)", () => {
  let database: PostgresSession;
  beforeAll(async () => {
    database = await startPostgres({ label: "crawl-stop-undated-price-0308" });
    database.applyFile(join(process.cwd(), "scripts/rls/session-fixture.sql"));
    for (const name of readdirSync(migrations).filter((name) => name.endsWith(".sql") && name < forward).sort()) {
      database.applyFile(join(migrations, name));
    }
  });

  afterAll(async () => database?.stop());

  it("refuses an undated snapshot before, keeps it after, and the rollback drops only that snapshot", async () => {
    expect((await database.attempt(save(undated))).ok).toBe(false);
    expect(database.sql(count)).toBe("0");

    database.applyFile(join(migrations, forward));
    const badDate = stop("01000000-0000-4000-8000-000000000014", '{"priceGbp":4.5,"source":"Fixture menu","observedOn":"soon","measure":"pint"}');
    expect((await database.attempt(save(badDate))).ok).toBe(false);
    const noSource = stop("01000000-0000-4000-8000-000000000015", '{"priceGbp":4.5,"source":" ","measure":"pint"}');
    expect((await database.attempt(save(noSource))).ok).toBe(false);
    expect(database.sql(count)).toBe("0");

    expect(database.sql(save(undated))).toBe("undated-crawl");
    expect(database.sql("select price_snapshot->>'priceGbp' from public.crawl_story_stops")).toBe("4.5");

    database.applyFile(join(migrations, "rollback", rollback));
    expect(database.sql(count)).toBe("1");
    expect(database.sql("select price_snapshot is null from public.crawl_story_stops")).toBe("t");
    database.sql("delete from public.crawl_stories where slug = 'undated-crawl'");
    expect((await database.attempt(save(undated))).ok).toBe(false);
  });
});
