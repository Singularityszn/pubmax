import { readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { postgresSkipReason, startPostgres, type PostgresSession } from "./helpers/postgres";

const directory = join(process.cwd(), "supabase/migrations");
const migration = "20261210205210_0317_night_profile_city_areas.sql";
const owner = "03170000-0000-4000-8000-000000000001";

describe.skipIf(postgresSkipReason())("Night Profile city areas migration", () => {
  let pg: PostgresSession;
  beforeAll(async () => {
    pg = await startPostgres({ label: "night-profile-city-areas-0317" });
    pg.applyFile(join(process.cwd(), "scripts/rls/session-fixture.sql"));
    for (const file of readdirSync(directory).filter((name) => name.endsWith(".sql") && name < migration).sort()) {
      pg.applyFile(join(directory, file));
    }
    pg.sql(`insert into auth.users(id) values ('${owner}')`);
  });
  afterAll(async () => pg?.stop());

  it("accepts new city areas and restores the old checks only when existing data fits", async () => {
    const insert = (city: string, area: string) => `insert into public.night_profiles(owner_id, city_id, night_area) values ('${owner}', '${city}', '${area}')`;
    expect((await pg.attempt(insert("manchester", "manchester-city-centre"))).ok).toBe(false);
    pg.applyFile(join(directory, migration));
    pg.sql(insert("manchester", "manchester-city-centre"));
    expect(pg.sql("select city_id || ':' || night_area from public.night_profiles")).toBe("manchester:manchester-city-centre");
    expect((await pg.attempt("update public.night_profiles set night_area = 'bad slug'")).ok).toBe(false);
    expect((await pg.attempt("update public.night_profiles set city_id = 'bad city'")).ok).toBe(false);
    const rollback = join(directory, "rollback", migration.replace(/\.sql$/, "_rollback.sql"));
    expect(() => pg.applyFile(rollback)).toThrow();
    expect(pg.sql("select night_area from public.night_profiles")).toBe("manchester-city-centre");
    pg.sql("update public.night_profiles set city_id = 'london', night_area = 'camden'");
    pg.applyFile(rollback);
    expect((await pg.attempt("update public.night_profiles set night_area = 'manchester-city-centre'")).ok).toBe(false);
    expect((await pg.attempt("update public.night_profiles set city_id = 'birmingham'")).ok).toBe(false);
  });
});
