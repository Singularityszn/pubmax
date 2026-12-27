// Migration 0333 on real PostgreSQL: only the service role reads or writes a
// pub's stock list, a line is added only through the function that holds the
// limit, one product is one line among the accounts that run the pub, a count
// needs its time, a line leaves with the account that wrote it, and the
// rollback leaves a database the store reads as "not ready".
//
// Migration 0340: a move is only ever added, and only through the two
// functions. A count sets the line and adds its move together. What a line
// has moved since its count is the same sum in SQL and in lib/pubStock.ts.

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

type Move = { line_key?: string; kind: string; tenths: number; order_id?: string; note?: string };
const count = (line: string, tenths: number, by = STAFF, writers = [STAFF]) => asServiceRole(
  `select public.count_pub_stock_line('${PUB}', array['${PUB}'], array['${writers.join("','")}']::uuid[], '${by}', '${line}', ${tenths})`);
const append = (moves: Move[], by = STAFF, writers = [STAFF]) => asServiceRole(
  `select public.append_pub_stock_moves('${PUB}', array['${PUB}'], array['${writers.join("','")}']::uuid[], '${by}', '${JSON.stringify(
    moves.map((move) => ({ line_key: "stout|11 gal keg", ...move })))}'::jsonb)`);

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

  it("gives a browser role nothing", async () => {
    for (const [role, sub] of [["anon", null], ["authenticated", USER]] as const) {
      for (const statement of ["select * from public.pub_stock_lines", "delete from public.pub_stock_lines",
        "update public.pub_stock_lines set count_tenths = 0, counted_at = now()", insert("Mild"),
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

  it("adds a move only through its functions, only for a line the pub reads, and never changes one (0340)", async () => {
    const line = pg.sql(asServiceRole("select id from public.pub_stock_lines where name = 'Stout'"));
    expect(pg.sql(count(line, 14))).toBe("t");
    expect(pg.sql(asServiceRole("select count_tenths || ':' || (counted_at is not null) from public.pub_stock_lines"))).toBe("14:true");
    // An account that does not run the pub counts nothing, and a line the pub does not read is not counted.
    expect(pg.sql(count(line, 0, LATER))).toBe("f");
    expect(pg.sql(count(line, 0, LATER, [LATER]))).toBe("f");
    expect(pg.sql(count("a3330000-0000-4000-8000-00000000000f", 0))).toBe("f");
    expect((await pg.attempt(count(line, -1))).ok).toBe(false);

    const order = "b3400000-0000-4000-8000-000000000001";
    expect(pg.sql(append([{ kind: "delivery", tenths: 20, order_id: order, note: "Thursday drop" }, { kind: "waste", tenths: -5 },
      { kind: "sale", tenths: -0.114 }, { kind: "correction", tenths: 2 },
      // Never a count, and never a product the list does not hold.
      { kind: "count", tenths: 3 }, { line_key: "mild|9 gal firkin", kind: "sale", tenths: -1 }]))).toBe("4");
    expect(pg.sql(append([{ kind: "sale", tenths: -1 }], LATER))).toBe("0");
    for (const refused of [append([{ kind: "delivery", tenths: 0 }]), append([{ kind: "delivery", tenths: -1 }]), append([{ kind: "waste", tenths: 5 }]),
      append([{ kind: "sale", tenths: 1 }]), append([{ kind: "correction", tenths: 0 }]), append([{ kind: "delivery", tenths: 9991 }]),
      append([{ kind: "theft", tenths: -1 }]), append([{ kind: "waste", tenths: -1, order_id: order }]),
      // One order delivers a line once.
      append([{ kind: "delivery", tenths: 20, order_id: order }]),
      asServiceRole(`insert into public.pub_stock_moves (venue_id, written_by, line_key, kind, tenths) values ('${PUB}', '${STAFF}', 'stout|11 gal keg', 'delivery', 10)`),
      asServiceRole("update public.pub_stock_moves set tenths = 1"), asServiceRole("delete from public.pub_stock_moves")]) {
      expect((await pg.attempt(refused)).ok).toBe(false);
    }
    expect(pg.sql(asServiceRole("select string_agg(kind || ':' || tenths, ',' order by seq) from public.pub_stock_moves")))
      .toBe("count:14.000,delivery:20.000,waste:-5.000,sale:-0.114,correction:2.000");
  });

  it("sums what a line has moved since its last count as lib/pubStock.ts does (0340)", async () => {
    const { movedSinceCount, onHandTenths } = await import("@/lib/pubStock");
    const line = pg.sql(asServiceRole("select id from public.pub_stock_lines where name = 'Stout'"));
    const agrees = () => {
      const held = JSON.parse(pg.sql(asServiceRole(`select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'tenths', tenths) order by seq), '[]'::jsonb)
        from public.pub_stock_moves where line_key = 'stout|11 gal keg'`))) as { kind: "count" | "sale"; tenths: number }[];
      // One statement gives the count and the moves after it, so the store never joins a count to another count's moves.
      const now = JSON.parse(pg.sql(asServiceRole(`select to_jsonb(h) from public.pub_stock_moved(array['${PUB}'], array['${STAFF}']::uuid[]) h where line_id = '${line}'`))) as
        { count_tenths: number; moved: number };
      expect(now.moved).toBeCloseTo(movedSinceCount(held), 3);
      expect(String(now.count_tenths)).toBe(pg.sql(asServiceRole("select count_tenths from public.pub_stock_lines where name = 'Stout'")));
      return onHandTenths(now.count_tenths, now.moved);
    };
    expect(agrees()).toBe(31);
    // A count starts again, and the next moves count from it.
    expect(pg.sql(count(line, 6))).toBe("t");
    expect(agrees()).toBe(6);
    expect(pg.sql(append([{ kind: "sale", tenths: -2.5 }, { kind: "delivery", tenths: 10 }]))).toBe("2");
    expect(agrees()).toBe(14);
    // An account that no longer runs the pub takes its moves out of the sum.
    expect(pg.sql(asServiceRole(`select count(*) from public.pub_stock_moved(array['${PUB}'], array['${LATER}']::uuid[])`))).toBe("0");
  });

  it("gives a browser role none of the moves, and a move leaves with the account that wrote it (0340)", async () => {
    for (const [role, sub] of [["anon", null], ["authenticated", STAFF]] as const) {
      for (const statement of ["select * from public.pub_stock_moves", "delete from public.pub_stock_moves", "update public.pub_stock_moves set tenths = 1",
        `insert into public.pub_stock_moves (venue_id, written_by, line_key, kind, tenths) values ('${PUB}', '${STAFF}', 'stout|11 gal keg', 'delivery', 10)`,
        `select public.count_pub_stock_line('${PUB}', array['${PUB}'], array['${STAFF}']::uuid[], '${STAFF}', gen_random_uuid(), 1)`,
        `select public.append_pub_stock_moves('${PUB}', array['${PUB}'], array['${STAFF}']::uuid[], '${STAFF}', '[]'::jsonb)`,
        `select * from public.pub_stock_moved(array['${PUB}'], array['${STAFF}']::uuid[])`]) {
        expect((await pg.attempt(asBrowserRole(role, sub, statement))).ok).toBe(false);
      }
    }
    expect(pg.sql("select count(*) from public.pub_stock_moves")).toBe("8");
    // A second member of staff records a delivery. Deleting that account takes only that move.
    expect(pg.sql(append([{ kind: "delivery", tenths: 10 }], LATER, [STAFF, LATER]))).toBe("1");
    pg.sql(`delete from auth.users where id = '${LATER}'`);
    expect(pg.sql("select count(*) || ':' || count(*) filter (where written_by = '" + STAFF + "') from public.pub_stock_moves")).toBe("8:8");
  });

  it("rolls back to a database the store reads as not ready, and applies again", async () => {
    const { stockNotReady } = await import("@/lib/pubStockStore");
    // 0340 goes first. The list keeps its last count, and a count still saves the way it did before the moves.
    pg.applyFile(resolve(MIGRATIONS, "rollback/20261227190000_0340_pub_stock_moves_rollback.sql"));
    expect(stockNotReady(new Error(pg.expectRefusal(asServiceRole("select * from public.pub_stock_moves"))))).toBe(true);
    expect(pg.expectRefusal(append([{ kind: "delivery", tenths: 10 }]))).toMatch(/append_pub_stock_moves.* does not exist/);
    pg.sql(asServiceRole("update public.pub_stock_lines set count_tenths = 9, counted_at = now()"));
    expect(pg.sql(asServiceRole("select count_tenths from public.pub_stock_lines"))).toBe("9");
    pg.applyFile(resolve(MIGRATIONS, "20261227190000_0340_pub_stock_moves.sql"));
    expect(pg.sql(asServiceRole("select count(*) from public.pub_stock_moves"))).toBe("0");
    pg.applyFile(resolve(MIGRATIONS, "rollback/20261227190000_0340_pub_stock_moves_rollback.sql"));
    pg.applyFile(resolve(MIGRATIONS, "rollback/20261227130000_0333_pub_stock_lines_rollback.sql"));
    expect(stockNotReady(new Error(pg.expectRefusal(asServiceRole("select * from public.pub_stock_lines"))))).toBe(true);
    pg.applyFile(resolve(MIGRATIONS, "20261227130000_0333_pub_stock_lines.sql"));
    expect(pg.sql(asServiceRole("select count(*) from public.pub_stock_lines"))).toBe("0");
  });
});
