// Migration 0336 on real PostgreSQL: a browser role reaches nothing, a tap
// lands only on the state and revision it saw, two taps at once give one
// winner, a pub keeps twelve areas under its own names, and the rollback
// removes all of it.

import { join } from "path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { VENUE_AREA_LIMIT, VENUE_AREA_STATES, transitionVenueArea, type VenueArea } from "@/lib/venueAreas";

import { asBrowserRole, asServiceRole, postgresSkipReason, startMigratedPostgres, type PostgresSession } from "./helpers/postgres";

const USER = "a3300000-0000-4000-8000-000000000001";
const PUB = "venue-crown";
const FILE = "20261227182000_0336_venue_areas";
const HOLDS = "20261227185000_0339_table_request_holds";

let pg: PostgresSession;
const sql = (statement: string) => pg.sql(statement);
const add = (name: string, venue = PUB, venues = `'${venue}'`, seats = "null") => asServiceRole(
  `select coalesce((select id::text from public.add_venue_area('${venue}', array[${venues}], '${name}', ${seats})), '')`);
const tap = (id: string, from: string, revision: number, to: string, venues = `'${PUB}'`) => asServiceRole(
  `select count(*) from public.set_venue_area_state('${id}', array[${venues}], '${from}', ${revision}, '${to}')`);

beforeAll(async () => {
  if (postgresSkipReason()) return;
  pg = await startMigratedPostgres({ label: "venue-areas-0336", database: "pubmax_venue_areas_0336" });
  sql(`insert into auth.users (id) values ('${USER}')`);
}, 300_000);
afterAll(async () => { await pg?.stop(); });

describe.skipIf(postgresSkipReason())("venue areas (0336)", () => {
  it("refuses every browser read, write and function call", async () => {
    const id = sql(add("The snug"));
    for (const [role, sub] of [["anon", null], ["authenticated", USER]] as const) {
      for (const statement of [
        "select count(*) from public.venue_areas",
        `insert into public.venue_areas (venue_id, name) values ('${PUB}', 'Mine')`,
        "update public.venue_areas set state = 'full'",
        "delete from public.venue_areas",
        `select * from public.add_venue_area('${PUB}', array['${PUB}'], 'Mine', null)`,
        `select * from public.set_venue_area_state('${id}', array['${PUB}'], 'free', 0, 'full')`,
      ]) {
        const refused = await pg.attempt(asBrowserRole(role, sub, statement));
        expect(refused.ok, `${role}: ${statement}`).toBe(false);
        expect(refused.said).toMatch(/42501|permission denied/);
      }
    }
    // The app's own role changes a state through the function alone.
    const direct = await pg.attempt(asServiceRole("update public.venue_areas set state = 'full'"));
    expect(direct.said).toMatch(/42501|permission denied/);
    expect(sql(`select state || ':' || revision from public.venue_areas where id = '${id}'`)).toBe("free:0");
  });

  it("takes a tap by the same rule as the app, and one of two taps at once", async () => {
    const id = sql(add("Garden", PUB, `'${PUB}'`, "24"));
    let revision = 0;
    for (const held of VENUE_AREA_STATES) for (const from of VENUE_AREA_STATES) for (const to of VENUE_AREA_STATES) {
      sql(`update public.venue_areas set state = '${held}' where id = '${id}'`);
      const area: VenueArea = { id, name: "Garden", seats: 24, state: held, revision, stateAt: "" };
      const moves = transitionVenueArea(area, from, revision, to, 0) !== area;
      expect(sql(tap(id, from, revision, to)), `${held}: ${from} to ${to}`).toBe(moves ? "1" : "0");
      if (moves) revision += 1;
    }
    sql(`update public.venue_areas set state = 'free' where id = '${id}'`);
    expect(sql(tap(id, "free", revision - 1, "held"))).toBe("0");
    expect(sql(tap(id, "free", revision, "held", "'venue-lamb'"))).toBe("0");
    const both = await pg.concurrentResults([tap(id, "free", revision, "held"), tap(id, "free", revision, "full")]);
    expect(both.sort()).toEqual(["0", "1"]);
    expect(sql(`select revision from public.venue_areas where id = '${id}'`)).toBe(String(revision + 1));
    const unknown = await pg.attempt(tap(id, sql(`select state from public.venue_areas where id = '${id}'`), revision + 1, "booked"));
    expect(unknown.said).toMatch(/venue_areas_state_check/);
  });

  it("keeps one of each name and twelve areas for a pub, under every id it has had", async () => {
    const lamb = "'venue-lamb', 'venue-lamb-old'";
    expect(sql(add("Back room", "venue-lamb", lamb))).not.toBe("");
    expect(sql(add("back ROOM", "venue-lamb", lamb))).toBe("");
    sql(`insert into public.venue_areas (venue_id, name) values ('venue-lamb-old', 'Cellar bar')`);
    expect(sql(add("Cellar Bar", "venue-lamb", lamb))).toBe("");
    // A pub may not write under an id that is not its own.
    expect(sql(add("Roof", "venue-crown", lamb))).toBe("");
    const names = Array.from({ length: VENUE_AREA_LIMIT }, (_, index) => `Room ${index}`);
    const added = await pg.concurrentResults(names.map((name) => add(name, "venue-lamb", lamb)));
    expect(added.filter(Boolean)).toHaveLength(VENUE_AREA_LIMIT - 2);
    expect(sql(`select count(*) from public.venue_areas where venue_id in (${lamb})`)).toBe(String(VENUE_AREA_LIMIT));
  });

  it("rolls back to nothing and applies again", () => {
    // The hold a table request keeps on an area (0331) goes first.
    pg.applyFile(join(process.cwd(), `supabase/migrations/rollback/${HOLDS}_rollback.sql`));
    pg.applyFile(join(process.cwd(), `supabase/migrations/rollback/${FILE}_rollback.sql`));
    expect(sql("select to_regclass('public.venue_areas') is null")).toBe("t");
    expect(sql("select count(*) from pg_proc where proname in ('add_venue_area', 'set_venue_area_state')")).toBe("0");
    pg.applyFile(join(process.cwd(), `supabase/migrations/${FILE}.sql`));
    pg.applyFile(join(process.cwd(), `supabase/migrations/${HOLDS}.sql`));
    expect(sql(add("The snug"))).not.toBe("");
  });
});
