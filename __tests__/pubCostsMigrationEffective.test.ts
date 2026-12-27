// Migrations 0332 and 0334 on real PostgreSQL: only the service role reads or
// writes a pub's costs and the ingredients of its mixed drinks, a line with no
// cost or quantity is refused, and each rollback leaves a database the store
// reads as "not ready".

import { resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { asBrowserRole, asServiceRole, postgresSkipReason, startMigratedPostgres, type PostgresSession } from "./helpers/postgres";

vi.mock("server-only", () => ({}));

const USER = "a3320000-0000-4000-8000-000000000001";
const PUB = "venue-crown";
const TABLES = ["pub_cost_lines", "pub_drink_costs", "pub_cost_settings"];
const MIGRATIONS = resolve(process.cwd(), "supabase/migrations");

let pg: PostgresSession;
const line = (values: string) => asServiceRole(`insert into public.pub_cost_lines
  (venue_id, supplier, product, pack, product_key, quantity, cost_pence, invoice_date) values ('${PUB}', 'Fennel & Hart', 'Guinness', '11 gal keg', 'guinness|11 gal keg', ${values}, '2026-12-17')`);

beforeAll(async () => {
  if (postgresSkipReason()) return;
  pg = await startMigratedPostgres({ label: "pub-costs-0332", database: "pubmax_pub_costs_0332" });
}, 300_000);
afterAll(async () => { await pg?.stop(); });

describe.skipIf(postgresSkipReason())("a pub's costs (0332)", () => {
  it("lets the service role keep a line, a link and a setting, and refuses a line with no cost", async () => {
    pg.sql(line("2, 34560"));
    const link = (key: string) => asServiceRole(`insert into public.pub_drink_costs (venue_id, field, product_key)
      values ('${PUB}', 'Guinness, pint', '${key}') on conflict (venue_id, field) do update set product_key = excluded.product_key`);
    pg.sql(link("guinness|50 l keg"));
    pg.sql(link("guinness|11 gal keg"));
    pg.sql(asServiceRole(`insert into public.pub_cost_settings (venue_id, draught_loss_percent) values ('${PUB}', 8)
      on conflict (venue_id) do update set draught_loss_percent = excluded.draught_loss_percent`));
    expect(pg.sql(asServiceRole("select product_key from public.pub_drink_costs"))).toBe("guinness|11 gal keg");
    for (const refused of [line("0, 34560"), line("1, 0"), line("1000, 34560"), line("1, 5000001"),
      asServiceRole(`update public.pub_cost_settings set draught_loss_percent = 26`),
      asServiceRole(`update public.pub_cost_lines set cost_pence = 1`)]) {
      expect((await pg.attempt(refused)).ok).toBe(false);
    }
    expect(pg.sql(asServiceRole("select quantity || ':' || cost_pence from public.pub_cost_lines"))).toBe("2:34560");
  });

  it("gives a browser role nothing", async () => {
    for (const [role, sub] of [["anon", null], ["authenticated", USER]] as const) {
      for (const table of TABLES) {
        for (const statement of [`select * from public.${table}`, `delete from public.${table}`, `update public.${table} set venue_id = 'x'`]) {
          expect((await pg.attempt(asBrowserRole(role, sub, statement))).ok).toBe(false);
        }
      }
    }
    expect(pg.sql("select count(*) from public.pub_cost_lines")).toBe("1");
  });

  it("keeps the ingredients of a mixed drink for the service role alone, and rolls them back on their own (0334)", async () => {
    const spec = (parts: string) => asServiceRole(`insert into public.pub_drink_specs (venue_id, field, parts)
      values ('${PUB}', 'Negroni, single drink', '${parts}'::jsonb) on conflict (venue_id, field) do update set parts = excluded.parts`);
    pg.sql(spec('[{"productKey":"gin|70 cl bottle","ml":25}]'));
    pg.sql(spec('[{"productKey":"gin|70 cl bottle","ml":25},{"productKey":"campari|70 cl bottle","ml":25}]'));
    expect(pg.sql(asServiceRole("select jsonb_array_length(parts) from public.pub_drink_specs"))).toBe("2");
    for (const refused of [spec("[]"), spec('{"productKey":"gin"}'), spec(JSON.stringify(Array.from({ length: 13 }, () => ({ productKey: "gin|70 cl", ml: 25 }))))]) {
      expect((await pg.attempt(refused)).ok).toBe(false);
    }
    for (const [role, sub] of [["anon", null], ["authenticated", USER]] as const) {
      for (const statement of ["select * from public.pub_drink_specs", "delete from public.pub_drink_specs", "update public.pub_drink_specs set field = 'x'"]) {
        expect((await pg.attempt(asBrowserRole(role, sub, statement))).ok).toBe(false);
      }
    }
    expect(pg.sql("select count(*) from public.pub_drink_specs")).toBe("1");

    const { costsNotReady, specsNotReady } = await import("@/lib/pubCostsStore");
    pg.applyFile(resolve(MIGRATIONS, "rollback/20261227140000_0334_pub_drink_specs_rollback.sql"));
    const gone = new Error(pg.expectRefusal(asServiceRole("select * from public.pub_drink_specs")));
    expect([specsNotReady(gone), costsNotReady(gone)]).toEqual([true, false]);
    expect(pg.sql(asServiceRole("select count(*) from public.pub_cost_lines"))).toBe("1");
    pg.applyFile(resolve(MIGRATIONS, "20261227140000_0334_pub_drink_specs.sql"));
    expect(pg.sql(asServiceRole("select count(*) from public.pub_drink_specs"))).toBe("0");
  });

  it("rolls back to a database the store reads as not ready, and applies again", async () => {
    const { costsNotReady } = await import("@/lib/pubCostsStore");
    pg.applyFile(resolve(MIGRATIONS, "rollback/20261227120000_0332_pub_costs_rollback.sql"));
    for (const table of TABLES) {
      expect(costsNotReady(new Error(pg.expectRefusal(asServiceRole(`select * from public.${table}`))))).toBe(true);
    }
    pg.applyFile(resolve(MIGRATIONS, "20261227120000_0332_pub_costs.sql"));
    expect(pg.sql(asServiceRole("select count(*) from public.pub_cost_lines"))).toBe("0");
  });
});
