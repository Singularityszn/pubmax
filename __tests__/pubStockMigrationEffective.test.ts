// Migration 0333 on real PostgreSQL: only the service role reads or writes a
// pub's stock list, a line is added only through the function that holds the
// limit, one product is one line among the accounts that run the pub, a count
// needs its time, a line leaves with the account that wrote it, and the
// rollback leaves a database the store reads as "not ready".

import { resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { asBrowserRole, asServiceRole, postgresSkipReason, startMigratedPostgres, type PostgresSession } from "./helpers/postgres";

vi.mock("server-only", () => ({}));

const USER = "a3330000-0000-4000-8000-000000000001";
const STAFF = "a3330000-0000-4000-8000-000000000002";
const LATER = "a3330000-0000-4000-8000-000000000003";
const PUB = "venue-crown";
const MIGRATIONS = resolve(process.cwd(), "supabase/migrations");

let pg: PostgresSession;
const insert = (name: string) => `insert into public.pub_stock_lines
  (venue_id, written_by, name, supplier, pack, line_key, par_tenths, tied) values ('${PUB}', '${USER}', '${name}', 'Fennel & Hart', '11 gal keg', lower('${name}') || '|11 gal keg', 20, false)`;
/** How many of these lines the pub's list took, for the accounts that run it now. */
const add = (names: string[], by = USER, writers = [USER, STAFF], max = 150, parTenths = 20) => asServiceRole(
  `select count(*) from public.add_pub_stock_lines('${PUB}', array['${PUB}'], array['${writers.join("','")}']::uuid[], '${by}', '${JSON.stringify(names.map((name) => ({
    name, supplier: "Fennel & Hart", pack: "11 gal keg", line_key: `${name.toLowerCase()}|11 gal keg`, par_tenths: parTenths, tied: false,
  })))}'::jsonb, ${max})`);

beforeAll(async () => {
  if (postgresSkipReason()) return;
  pg = await startMigratedPostgres({ label: "pub-stock-0333", database: "pubmax_pub_stock_0333" });
  pg.sql(`insert into auth.users (id) values ('${USER}'), ('${STAFF}'), ('${LATER}')`);
}, 300_000);
afterAll(async () => { await pg?.stop(); });

describe.skipIf(postgresSkipReason())("a pub's stock list (0333)", () => {
  it("lets the service role keep and count a line, and refuses a second copy or a bad amount", async () => {
    expect(pg.sql(add(["Guinness"]))).toBe("1");
    pg.sql(asServiceRole("update public.pub_stock_lines set count_tenths = 14, counted_at = now(), tied = true"));
    // One product is one line for the pub, whoever of its staff adds it. An account that does not run the pub adds nothing.
    expect(pg.sql(add(["Guinness"]))).toBe("0");
    expect(pg.sql(add(["Guinness"], STAFF))).toBe("0");
    expect(pg.sql(add(["Stout"], LATER))).toBe("0");
    for (const refused of [asServiceRole(insert("Stout")), add(["Stout"], USER, [USER], 150, 0), add(["Porter"], USER, [USER], 150, 9991),
      asServiceRole("update public.pub_stock_lines set count_tenths = -1"),
      asServiceRole("update public.pub_stock_lines set count_tenths = null"),
      asServiceRole("update public.pub_stock_lines set counted_at = null")]) {
      expect((await pg.attempt(refused)).ok).toBe(false);
    }
    expect(pg.sql(asServiceRole("select name || ':' || par_tenths || ':' || count_tenths || ':' || tied from public.pub_stock_lines"))).toBe("Guinness:20:14:true");
  });

  it("keeps a full list full, and keeps a later operator's lines apart from the earlier operator's", () => {
    // Room for one more: the first new line goes in and the rest stay out. A line the list holds takes no room.
    expect(pg.sql(add(["Guinness", "Stout", "Porter", "Stout"], STAFF, [USER, STAFF], 2))).toBe("1");
    expect(pg.sql(add(["Mild"], USER, [USER, STAFF], 2))).toBe("0");
    // The later operator starts from nothing: the same product is its own row, and the earlier rows are not counted against it.
    expect(pg.sql(add(["Guinness", "Stout", "Mild"], LATER, [LATER], 2))).toBe("2");
    expect(pg.sql(asServiceRole("select string_agg(name, ',' order by name) from public.pub_stock_lines where written_by <> '" + LATER + "'"))).toBe("Guinness,Stout");
    pg.sql(asServiceRole(`delete from public.pub_stock_lines where written_by <> '${USER}'`));
  });

  it("rejects a rename to another operator’s product and clears the count on a pack change", () => {
    expect(pg.sql(add(["Porter"], STAFF))).toBe("1");
    const edit = (name: string, pack: string) => asServiceRole(
      `select public.edit_pub_stock_line(id, array['${PUB}'], array['${USER}', '${STAFF}']::uuid[],
        '${JSON.stringify({name, pack, supplier: "Test", line_key: name.toLowerCase() + "|" + pack, par_tenths: 20, tied: false})}'::jsonb)
        from public.pub_stock_lines where written_by = '${USER}'`);
    expect(pg.sql(edit("Porter", "11 gal keg"))).toBe("duplicate");
    expect(pg.sql(edit("Guinness", "5 gal keg"))).toBe("saved");
    expect(pg.sql("select count(*) from public.pub_stock_lines where count_tenths is not null")).toBe("0");
    pg.sql(asServiceRole(`delete from public.pub_stock_lines where written_by = '${STAFF}'`));
  });

  it("gives a browser role nothing", async () => {
    for (const [role, sub] of [["anon", null], ["authenticated", USER]] as const) {
      for (const statement of ["select * from public.pub_stock_lines", "delete from public.pub_stock_lines",
        "update public.pub_stock_lines set count_tenths = 0, counted_at = now()", insert("Mild"),
        `select public.edit_pub_stock_line(null, array['${PUB}'], array['${USER}']::uuid[], '{}'::jsonb)`,
        `select * from public.add_pub_stock_lines('${PUB}', array['${PUB}'], array['${USER}']::uuid[], '${USER}', '[]'::jsonb, 150)`]) {
        expect((await pg.attempt(asBrowserRole(role, sub, statement))).ok).toBe(false);
      }
    }
    expect(pg.sql("select count(*) from public.pub_stock_lines")).toBe("1");
  });

  it("leaves with the account: deleting the auth user erases the lines it wrote and nobody else's", () => {
    expect(pg.sql(add(["Stout"], STAFF))).toBe("1");
    pg.sql(`delete from auth.users where id = '${USER}'`);
    expect(pg.sql("select string_agg(name || ':' || written_by, ',') from public.pub_stock_lines")).toBe(`Stout:${STAFF}`);
  });

  it("rolls back to a database the store reads as not ready, and applies again", async () => {
    const { stockNotReady } = await import("@/lib/pubStockStore");
    pg.applyFile(resolve(MIGRATIONS, "rollback/20261227130000_0333_pub_stock_lines_rollback.sql"));
    expect(stockNotReady(new Error(pg.expectRefusal(asServiceRole("select * from public.pub_stock_lines"))))).toBe(true);
    pg.applyFile(resolve(MIGRATIONS, "20261227130000_0333_pub_stock_lines.sql"));
    expect(pg.sql(asServiceRole("select count(*) from public.pub_stock_lines"))).toBe("0");
  });
});
