import { readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { asServiceRole, postgresSkipReason, startPostgres, type PostgresSession } from "./helpers/postgres";

const skip = postgresSkipReason();
const root = join(process.cwd(), "supabase/migrations");
const migration = "20261202000100_0287_price_points.sql";
const user = "a0000000-0000-4000-8000-000000000287";
let database: PostgresSession;
let profile: string;
const points = () => database.sql("select coalesce(sum(points), 0) from pubmax_private.price_points_ledger");
function log(pub = "pub-points", price = 5, bill = false, at = "statement_timestamp()") {
  return `select public.create_one_tap_price_pair_atomic('${pub}', 'beer', ${price * 100}, 'profile:${profile}',
    'price_hero', ${at}, jsonb_build_object('venue_id', '${pub}', 'handle', 'price_hero', 'drink', 'Beer',
    'measure', 'pint', 'price_gbp', ${price}, 'price_evidence', 'unchecked', 'passed_down_note', '', 'era', '',
    'vibe_tags', '[]'::jsonb, 'visibility', 'public', 'status', 'visible', 'provenance', 'contributor',
    'receipt_photo_key', ${bill ? "'bill.jpg'" : "null"}, 'created_at', ${at}, 'report_count', 0))`;
}
function save(pub?: string, price?: number, bill?: boolean) {
  return JSON.parse(database.sql(asServiceRole(log(pub, price, bill))));
}
beforeAll(async () => {
  if (skip) return;
  database = await startPostgres({ label: "price-points-0287" });
  database.applyFile(join(process.cwd(), "scripts/rls/session-fixture.sql"));
  for (const file of readdirSync(root).filter((name) => name.endsWith(".sql") && name < migration).sort()) database.applyFile(join(root, file));
  database.sql(`insert into auth.users(id) values ('${user}')`);
  profile = JSON.parse(database.sql(`select public.claim_pubmaxx_handle('${user}', 'price_hero')`)).profile_id;
  expect(database.sql("select to_regclass('pubmax_private.price_points_ledger') is null")).toBe("t");
  expect(save("before-migration").created).toBe(true);
  database.applyFile(join(root, migration));
  expect(points()).toBe("0");
}, 600_000);
afterAll(async () => { if (database) await database.stop(); });
beforeEach(() => {
  if (!skip) database.sql("truncate public.pint_drops, public.community_prices, pubmax_private.price_point_writes cascade");
});

describe.skipIf(skip !== null)("price points", () => {
  it("awards a new price and bill atomically, then refuses duplicate and cooldown farming", () => {
    const first = save(undefined, 5, true);
    expect(points()).toBe("15");
    expect(database.sql(asServiceRole(`select public.price_points_earned('${first.drop.id}', '${profile}')`))).toBe("15");
    expect(save().created).toBe(false);
    expect(database.sql(asServiceRole(log(undefined, 5, false, "statement_timestamp() + interval '10 seconds'")))).toContain('"created": true');
    expect(points()).toBe("15");
    database.sql(`update public.community_prices set hidden_at = now() where id = '${first.price.id}'`);
    expect(points()).toBe("0");
  });
  it("gives a correction bonus but only the base for the same recent price", () => {
    database.sql(`insert into public.community_prices(venue_id, drink_category, price_pennies, actor, submitted_at)
      values ('pub-points', 'beer', 500, 'another-person', now() - interval '1 day'),
        ('pub-corrected', 'beer', 500, 'another-person', now() - interval '1 day')`);
    save();
    expect(points()).toBe("5");
    save("pub-corrected", 6);
    expect(points()).toBe("15");
  });
  it("serialises concurrent awards and caps all price points at 50", async () => {
    await database.concurrentResults(Array.from({ length: 8 }, (_, i) => asServiceRole(log(`pub-${i}`, 5, true))));
    expect(points()).toBe("50");
    database.sql("update public.pint_drops set price_evidence = 'receipt'");
    expect(points()).toBe("50");
  });
  it("caps a later checked award and never grants it twice", () => {
    save("a", 5, true); save("b", 5, true); const c = save("c", 5, true);
    database.sql(`update public.pint_drops set price_evidence = 'receipt' where id = '${c.drop.id}'`);
    expect(points()).toBe("50");
    database.sql(`update public.pint_drops set price_evidence = 'receipt' where id = '${c.drop.id}'`);
    expect(points()).toBe("50");
  });
  it("claws back a rejected observation and keeps the cooldown spent", () => {
    const first = save();
    database.sql(`update public.community_prices set hidden_at = now() where id = '${first.price.id}'`);
    expect(points()).toBe("0");
    save(undefined, 6);
    expect(points()).toBe("0");
  });
  it("reverses a replaced write and a hidden Pint Drop", () => {
    save(); const next = save(undefined, 6);
    expect(points()).toBe("0");
    const other = save("other");
    database.sql(`update public.pint_drops set status = 'hidden' where id = '${other.drop.id}'`);
    expect(points()).toBe("0");
    expect(next.created).toBe(true);
  });
  it("keeps the ledger private and publishes only eligible weekly awards", () => {
    const first = save();
    expect(database.sql(asServiceRole("select points from public.weekly_price_heroes()"))).toBe("10");
    database.sql(`update public.pint_drops set visibility = 'anonymous' where id = '${first.drop.id}'`);
    expect(database.sql(asServiceRole("select count(*) from public.weekly_price_heroes()"))).toBe("0");
    expect(database.sql(asServiceRole(`select logged from public.read_price_points('${profile}')`))).toBe("10");
    for (const role of ["anon", "authenticated", "service_role"]) {
      expect(database.expectRefusal(`set role ${role}; select * from pubmax_private.price_points_ledger`)).toContain("permission denied");
      expect(database.expectRefusal(`set role ${role}; update pubmax_private.price_points_ledger set points = 50`)).toContain("permission denied");
    }
    for (const role of ["anon", "authenticated"]) {
      expect(database.expectRefusal(`set role ${role}; select * from public.weekly_price_heroes()`)).toContain("permission denied");
      expect(database.expectRefusal(`set role ${role}; select * from public.read_price_points('${profile}')`)).toContain("permission denied");
      expect(database.expectRefusal(`set role ${role}; select public.price_points_earned('${first.drop.id}', '${profile}')`)).toContain("permission denied");
    }
    expect(database.sql("select count(*) from pubmax_private.price_points_ledger where created_at < now() - interval '1 minute'")).toBe("0");
  });
  it("awards a standalone pint price and leaves other measures unscored", () => {
    database.sql(`insert into public.pint_drops
      (id, venue_id, handle, drink, measure, price_gbp, price_evidence, passed_down_note, era, provenance, status, visibility)
      values (extensions.gen_random_uuid(), 'standalone', 'price_hero', 'Beer', 'pint', 5, 'unchecked', '', '', 'contributor', 'visible', 'public'),
        (extensions.gen_random_uuid(), 'other-measure', 'price_hero', 'Beer', 'half', 3, 'unchecked', '', '', 'contributor', 'visible', 'public')`);
    expect(points()).toBe("10");
    expect(database.sql(asServiceRole(`select count(*) from public.read_price_points('${profile}') where logged = 0`))).toBe("1");
  });
  it("rolls back the ledger without changing the price or drop", () => {
    save();
    database.applyFile(join(root, "rollback", migration.replace(".sql", "_rollback.sql")));
    expect(database.sql("select to_regclass('pubmax_private.price_points_ledger') is null")).toBe("t");
    expect(database.sql("select count(*) from public.pint_drops")).toBe("1");
    expect(save("after-rollback").created).toBe(true);
  });
});
