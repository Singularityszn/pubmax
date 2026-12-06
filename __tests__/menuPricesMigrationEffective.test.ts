import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { postgresSkipReason, startPostgres, type PostgresSession } from "./helpers/postgres";

const skipReason = postgresSkipReason();
const migrations = join(process.cwd(), "supabase/migrations");
const migration = "20261201021800_0278_menu_checked_prices";
let db: PostgresSession;

describe.skipIf(skipReason !== null)("menu photo evidence", () => {
  beforeAll(async () => {
    db = await startPostgres({ label: "menu-prices", database: "fake_menu_prices" });
    db.sql("create table public.pint_drops (venue_photo_key text, price_gbp numeric, price_evidence text)");
  });
  afterAll(async () => db?.stop());

  it("requires the photo and keeps a menu outside billed pint prices", async () => {
    db.sql("insert into public.pint_drops (price_gbp) values (3.21)");
    db.applyFile(join(migrations, migration + ".sql"));
    const insert = (photo: string, price: string) => `insert into public.pint_drops (menu_prices, venue_photo_key, price_gbp) values ('[{"name":"Test Fizz","pricePence":321}]', ${photo}, ${price})`;
    expect((await db.attempt(insert("null", "null"))).ok).toBe(false);
    expect((await db.attempt(insert("'fake-photo'", "3.21"))).ok).toBe(false);
    db.sql(insert("'fake-photo'", "null"));
    expect(db.sql("select count(*) from public.pint_drops")).toBe("2");
    db.applyFile(join(migrations, "rollback", migration + "_rollback.sql"));
    expect(db.sql("select count(*) from public.pint_drops")).toBe("2");
    expect((await db.attempt("select menu_prices from public.pint_drops")).ok).toBe(false);
  });
});
