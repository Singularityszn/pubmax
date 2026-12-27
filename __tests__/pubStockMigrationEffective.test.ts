// Migration 0333 on real PostgreSQL: only the service role reads or writes a
// pub's stock list, a line is added only through the function that holds the
// limit, one product is one line among the accounts that run the pub, a count
// needs its time, a line leaves with the account that wrote it, and the
// rollback leaves a database the store reads as "not ready".
//
// Migration 0340: a move is only ever added, and only through the two
// functions. A count sets the line and adds its move together. What a line
// has moved since its count is the same sum in SQL and in lib/pubStock.ts.
//
// Migration 0342: an order is saved and moved only through its two functions.
// A move checks the status and the revision, by the same table as
// lib/pubOrders.ts, and receiving adds the deliveries once.

import { resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { asBrowserRole, asServiceRole, postgresSkipReason, startMigratedPostgres, type PostgresSession } from "./helpers/postgres";

vi.mock("server-only", () => ({}));

const USER = "a3330000-0000-4000-8000-000000000001";
const STAFF = "a3330000-0000-4000-8000-000000000002";
const LATER = "a3330000-0000-4000-8000-000000000003";
const CELLAR = "a3330000-0000-4000-8000-000000000004";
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

const TEAM = [STAFF, CELLAR];
const STOUT = { line_key: "stout|11 gal keg", name: "Stout", pack: "11 gal keg", ordered: 3, received: null };
const MILD = { line_key: "mild|9 gal firkin", name: "Mild", pack: "9 gal firkin", ordered: 1, received: null };
/** The new order's id, or an empty string when the function saved none. */
const order = (lines: unknown[] = [STOUT, MILD], by = STAFF, writers = TEAM, max = 100) => asServiceRole(
  `select public.add_pub_supplier_order('${PUB}', array['${PUB}'], array['${writers.join("','")}']::uuid[], '${by}', 'Fennel & Hart', '${JSON.stringify(lines)}'::jsonb, ${max})`);
const moveOrder = (id: string, to: string, revision: number, received: Record<string, number> | null = null, by = STAFF, writers = TEAM) => asServiceRole(
  `select public.move_pub_supplier_order('${PUB}', array['${PUB}'], array['${writers.join("','")}']::uuid[], '${by}', '${id}', '${to}', ${revision}, ${
    received ? `'${JSON.stringify(received)}'::jsonb` : "null"})`);
const ALL_IN = { "stout|11 gal keg": 2, "mild|9 gal firkin": 1 };

beforeAll(async () => {
  if (postgresSkipReason()) return;
  pg = await startMigratedPostgres({ label: "pub-stock-0333", database: "pubmax_pub_stock_0333" });
  pg.sql(`insert into auth.users (id) values ('${USER}'), ('${STAFF}'), ('${LATER}'), ('${CELLAR}')`);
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

  it("saves an order only through its function, and holds a pub at its limit of open orders (0342)", async () => {
    const id = pg.sql(order());
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(pg.sql(asServiceRole("select status || ':' || revision || ':' || jsonb_array_length(lines) || ':' || (sent_at is null) || ':' || (closed_at is null) from public.pub_supplier_orders")))
      .toBe("draft:1:2:true:true");
    // An account that does not run the pub saves nothing, and neither does an order that names one product twice.
    expect(pg.sql(order([STOUT], LATER))).toBe("");
    expect(pg.sql(order([STOUT, STOUT]))).toBe("");
    // The limit counts open orders only: with one open and a limit of one, the next is refused.
    expect(pg.sql(order([STOUT], STAFF, TEAM, 1))).toBe("");
    for (const refused of [order([]), asServiceRole("update public.pub_supplier_orders set status = 'received', closed_at = now()"),
      asServiceRole("delete from public.pub_supplier_orders"),
      asServiceRole(`insert into public.pub_supplier_orders (venue_id, written_by, supplier, lines) values ('${PUB}', '${STAFF}', 'Fennel & Hart', '[{}]'::jsonb)`)]) {
      expect((await pg.attempt(refused)).ok).toBe(false);
    }
    for (const broken of ["set status = 'lost'", "set status = 'received'", "set sent_at = now()", "set closed_at = now()", "set revision = 0"]) {
      expect((await pg.attempt(`update public.pub_supplier_orders ${broken}`)).ok).toBe(false);
    }
    expect(pg.sql("select count(*) from public.pub_supplier_orders")).toBe("1");
  });

  it("moves an order by the same table as lib/pubOrders.ts, and only at the revision the caller read (0342)", async () => {
    const { canMoveOrder } = await import("@/lib/pubOrders");
    const statuses = ["draft", "sent", "received", "cancelled"] as const;
    for (const from of statuses) {
      for (const to of statuses) {
        const id = pg.sql(order([STOUT]));
        const revision = from === "draft" ? 1 : 2;
        if (from !== "draft") expect(pg.sql(moveOrder(id, from, 1, { "stout|11 gal keg": 0 }))).toBe("saved");
        expect(`${from}>${to}:${pg.sql(moveOrder(id, to, revision, { "stout|11 gal keg": 0 }))}`).toBe(`${from}>${to}:${canMoveOrder(from, to) ? "saved" : "conflict"}`);
      }
    }
    const id = pg.sql(asServiceRole("select id from public.pub_supplier_orders where jsonb_array_length(lines) = 2"));
    expect(pg.sql(moveOrder(id, "sent", 2))).toBe("conflict");
    expect(pg.sql(moveOrder(id, "sent", 1, null, LATER))).toBe("missing");
    expect(pg.sql(moveOrder(id, "sent", 1, null, CELLAR, [CELLAR]))).toBe("missing");
    expect(pg.sql(moveOrder("a3330000-0000-4000-8000-00000000000f", "sent", 1))).toBe("missing");
    expect(pg.sql(asServiceRole(`select status || ':' || revision from public.pub_supplier_orders where id = '${id}'`))).toBe("draft:1");
    // A second member of staff marks it sent.
    expect(pg.sql(moveOrder(id, "sent", 1, null, CELLAR))).toBe("saved");
    expect(pg.sql(asServiceRole(`select status || ':' || revision || ':' || (sent_at is not null) || ':' || (closed_at is null) from public.pub_supplier_orders where id = '${id}'`))).toBe("sent:2:true:true");
  });

  it("receives an order into the stock record once (0342)", () => {
    const id = pg.sql(asServiceRole("select id from public.pub_supplier_orders where status = 'sent' and jsonb_array_length(lines) = 2"));
    const held = () => pg.sql(asServiceRole(`select (select count_tenths from public.pub_stock_lines where name = 'Stout')
      + coalesce((select moved from public.pub_stock_moved(array['${PUB}'], array['${TEAM.join("','")}']::uuid[])), 0)`));
    const before = Number(held());
    // Every line needs a whole number of packs, and no other product is named.
    const short: (Record<string, number> | null)[] = [null, { "stout|11 gal keg": 2 }, { "stout|11 gal keg": 2.5, "mild|9 gal firkin": 1 },
      { "stout|11 gal keg": -1, "mild|9 gal firkin": 1 }, { "stout|11 gal keg": 1000, "mild|9 gal firkin": 1 }, { ...ALL_IN, "porter|9 gal firkin": 1 }];
    for (const received of short) {
      expect(pg.sql(moveOrder(id, "received", 2, received))).toBe("invalid");
    }
    // An amount that is not a number, or a list in place of the map, is refused the same way and raises nothing.
    for (const received of [`{"stout|11 gal keg": "two", "mild|9 gal firkin": 1}`, `[2, 1]`, `"all"`]) {
      expect(pg.sql(moveOrder(id, "received", 2).replace(", null)", `, '${received}'::jsonb)`))).toBe("invalid");
    }
    expect(Number(held())).toBe(before);

    expect(pg.sql(moveOrder(id, "received", 2, ALL_IN, CELLAR))).toBe("saved");
    expect(pg.sql(asServiceRole(`select status || ':' || revision || ':' || (closed_at is not null) || ':' || (lines->0->>'received') || ':' || (lines->1->>'received')
      from public.pub_supplier_orders where id = '${id}'`))).toBe("received:3:true:2:1");
    // One delivery for the line the stock list holds, written by the account that received it. Mild is not on the list.
    expect(pg.sql(asServiceRole(`select string_agg(line_key || ':' || kind || ':' || tenths || ':' || written_by, ',') from public.pub_stock_moves where order_id = '${id}'`)))
      .toBe(`stout|11 gal keg:delivery:20.000:${CELLAR}`);
    expect(Number(held())).toBe(before + 20);

    for (const [revision, to] of [[2, "received"], [3, "received"], [3, "sent"], [3, "cancelled"]] as const) {
      expect(pg.sql(moveOrder(id, to, revision, ALL_IN))).toBe("conflict");
    }
    expect(pg.sql(asServiceRole(`select count(*) from public.pub_stock_moves where order_id = '${id}'`))).toBe("1");
    expect(Number(held())).toBe(before + 20);
  });

  it("gives a browser role none of the orders, and an order leaves with the account that wrote it (0342)", async () => {
    const orders = pg.sql("select count(*) from public.pub_supplier_orders");
    for (const [role, sub] of [["anon", null], ["authenticated", STAFF]] as const) {
      for (const statement of ["select * from public.pub_supplier_orders", "delete from public.pub_supplier_orders", "update public.pub_supplier_orders set revision = 9",
        `insert into public.pub_supplier_orders (venue_id, written_by, supplier, lines) values ('${PUB}', '${STAFF}', 'Fennel & Hart', '[{}]'::jsonb)`,
        `select public.add_pub_supplier_order('${PUB}', array['${PUB}'], array['${STAFF}']::uuid[], '${STAFF}', 'Fennel & Hart', '[{}]'::jsonb, 20)`,
        `select public.move_pub_supplier_order('${PUB}', array['${PUB}'], array['${STAFF}']::uuid[], '${STAFF}', gen_random_uuid(), 'sent', 1, null)`]) {
        expect((await pg.attempt(asBrowserRole(role, sub, statement))).ok).toBe(false);
      }
    }
    expect(pg.sql("select count(*) from public.pub_supplier_orders")).toBe(orders);
    // The cellar hand wrote one order and received another's. Deleting that account takes its order and its delivery, and no order of anybody else.
    const own = pg.sql(order([STOUT], CELLAR));
    expect(pg.sql(`select count(*) from public.pub_stock_moves where written_by = '${CELLAR}' and order_id is not null`)).toBe("1");
    pg.sql(`delete from auth.users where id = '${CELLAR}'`);
    expect(pg.sql(`select count(*) from public.pub_supplier_orders where id = '${own}'`)).toBe("0");
    expect(pg.sql("select count(*) || ':' || count(*) filter (where written_by = '" + STAFF + "') from public.pub_supplier_orders")).toBe(`${orders}:${orders}`);
    expect(pg.sql(`select count(*) from public.pub_stock_moves where written_by = '${CELLAR}'`)).toBe("0");
  });

  it("rolls back to a database the store reads as not ready, and applies again", async () => {
    const { stockNotReady } = await import("@/lib/pubStockStore");
    const { ordersNotReady } = await import("@/lib/pubOrdersStore");
    // 0342 goes first. The deliveries it added stay in the stock record.
    pg.applyFile(resolve(MIGRATIONS, "rollback/20261227210000_0342_pub_supplier_orders_rollback.sql"));
    expect(ordersNotReady(new Error(pg.expectRefusal(asServiceRole("select * from public.pub_supplier_orders"))))).toBe(true);
    expect(pg.expectRefusal(order())).toMatch(/add_pub_supplier_order.* does not exist/);
    pg.applyFile(resolve(MIGRATIONS, "20261227210000_0342_pub_supplier_orders.sql"));
    expect(pg.sql(asServiceRole("select count(*) from public.pub_supplier_orders"))).toBe("0");
    pg.applyFile(resolve(MIGRATIONS, "rollback/20261227210000_0342_pub_supplier_orders_rollback.sql"));
    // Then 0340. The list keeps its last count, and a count still saves the way it did before the moves.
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
