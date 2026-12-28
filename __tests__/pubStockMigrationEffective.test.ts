// Migration 0333 on real PostgreSQL: only the service role reads or writes a
// pub's stock list, a line is added only through the function that holds the
// limit, one product is one line among the accounts that run the pub, a count
// needs its time, a line leaves with the account that wrote it, and the
// rollback leaves a database the store reads as "not ready".
//
// Migration 0344: a move is added only through the two functions and never
// changed. A line that becomes another product starts its record again. A move belongs to its line: a count or a delivery stands when the
// person who wrote it leaves, and a later operator reads none of it. The same
// attempt sent twice is booked once. A count made on an old figure is refused,
// and a count waits for a delivery on the same line. A count saved without its
// place in the record raises. The pub's staff read a line's whole record.
// What a line has moved since its count is the same sum in SQL and in lib/pubStock.ts.

import { resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { hold } from "./helpers/crewAdmissionHarness";
import { asBrowserRole, asServiceRole, postgresSkipReason, startMigratedPostgres, type PostgresSession } from "./helpers/postgres";
import { postgresPoll } from "./helpers/postgresPoll";

vi.mock("server-only", () => ({}));

const USER = "a3330000-0000-4000-8000-000000000001";
const STAFF = "a3330000-0000-4000-8000-000000000002";
const LATER = "a3330000-0000-4000-8000-000000000003";
const NEXT = "a3330000-0000-4000-8000-000000000004";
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

type Move = { line_key?: string; line_id?: string; kind: string; tenths: number; order_id?: string; note?: string; key?: string | null };
const writersOf = (writers: string[] | null) => (writers ? `array['${writers.join("','")}']::uuid[]` : "null");
/** The new move's place, "0" when the line moved after `seen`, "-1" when only a first count was wanted and the line had one, "" when the pub reads no such line. */
/** `key` is the product and pack the caller counted. Without one, the call names the key the line has now. */
/** `tried` is the key of the attempt. Without one, every call is a new count. */
const countCall = (line: string, tenths: number, by = STAFF, writers: string[] | null = [STAFF], seen: number | null = null, onlyUncounted = false, ids = [PUB], key: string | null = null, tried: string | null = null) =>
  `select public.count_pub_stock_line('${PUB}', array['${ids.join("','")}'], ${writersOf(writers)}, '${by}', '${line}', ${
    key === null ? `(select line_key from public.pub_stock_lines where id = '${line}')` : `'${key}'`}, ${tenths}, ${seen ?? "null"}, ${onlyUncounted}${tried === null ? "" : `, '${tried}'`})`;
const count = (...call: Parameters<typeof countCall>) => asServiceRole(countCall(...call));
let attempt = 0;
/** Each move gets its own key, as each attempt does, unless the test names one. */
const appendCall = (moves: Move[], by = STAFF, writers: string[] | null = [STAFF], ids = [PUB]) =>
  `select public.append_pub_stock_moves('${PUB}', array['${ids.join("','")}'], ${writersOf(writers)}, '${by}', '${JSON.stringify(
    moves.map((move) => ({ line_key: "stout|11 gal keg", key: `attempt-${(attempt += 1)}`, ...move })))}'::jsonb)`;
const append = (...call: Parameters<typeof appendCall>) => asServiceRole(appendCall(...call));
/** What the pub reads for its Stout line, as the accounts in `writers` run it. */
const stout = (writers = [STAFF]) => pg.sql(asServiceRole(
  `select h.count_tenths || ':' || trim_scale(h.moved) from public.pub_stock_moved(array['${PUB}'], ${writersOf(writers)}) h
    join public.pub_stock_lines s on s.id = h.line_id where s.name = 'Stout'`));

beforeAll(async () => {
  if (postgresSkipReason()) return;
  pg = await startMigratedPostgres({ label: "pub-stock-0333", database: "pubmax_pub_stock_0333" });
  pg.sql(`insert into auth.users (id) values ('${USER}'), ('${STAFF}'), ('${LATER}')`);
}, 300_000);
afterAll(async () => { await pg?.stop(); });

describe.skipIf(postgresSkipReason())("a pub's stock list (0333)", () => {
  it("lets the service role keep and count a line, and refuses a second copy or a bad amount", async () => {
    expect(pg.sql(add(["Guinness"]))).toBe("1");
    expect(Number(pg.sql(count(pg.sql("select id from public.pub_stock_lines"), 14, USER, [USER, STAFF])))).toBeGreaterThan(0);
    pg.sql(asServiceRole("update public.pub_stock_lines set tied = true"));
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

  it("adds a move only through its functions, only for a line the pub reads, once for each key, and never changes one (0344)", async () => {
    const line = pg.sql(asServiceRole("select id from public.pub_stock_lines where name = 'Stout'"));
    const first = pg.sql(count(line, 14));
    expect(Number(first)).toBeGreaterThan(0);
    // The line holds its own anchor: the place of its last count.
    expect(pg.sql(asServiceRole("select count_tenths || ':' || (counted_at is not null) || ':' || counted_seq from public.pub_stock_lines"))).toBe(`14:true:${first}`);
    // An account that does not run the pub counts nothing, and a line the pub does not read is not counted. No list of operators is no operator.
    expect(pg.sql(count(line, 0, LATER))).toBe("");
    expect(pg.sql(count(line, 0, LATER, [LATER]))).toBe("");
    expect(pg.sql(count(line, 0, STAFF, null))).toBe("");
    expect(pg.sql(count("a3330000-0000-4000-8000-00000000000f", 0))).toBe("");
    // A count of another pack, made on a screen from before a rename, is no count of this line.
    expect(pg.sql(count(line, 0, STAFF, [STAFF], null, false, [PUB], "guinness|9 gal keg"))).toBe("");
    expect((await pg.attempt(count(line, -1))).ok).toBe(false);
    // A first count only: this line has a count, so nothing changes and no move is added. A line the pub does not read is still no line.
    expect(pg.sql(count(line, 99, STAFF, [STAFF], null, true))).toBe("-1");
    expect(pg.sql(count("a3330000-0000-4000-8000-00000000000f", 99, STAFF, [STAFF], null, true))).toBe("");
    expect(pg.sql("select (select count_tenths from public.pub_stock_lines) || ':' || (select count(*) from public.pub_stock_moves)")).toBe("14:1");

    const order = "b3400000-0000-4000-8000-000000000001";
    const drop: Move[] = [{ kind: "delivery", tenths: 20, order_id: order, note: "Thursday drop", key: `order:${order}` }, { kind: "waste", tenths: -5, key: "waste-0001" },
      { kind: "sale", tenths: -0.113636, key: "tab:0007:1" }, { line_id: line, kind: "correction", tenths: 2, key: "correction-1" },
      // Never a count, and never a product the list does not hold.
      { kind: "count", tenths: 3, key: "count-0001" }, { line_key: "mild|9 gal firkin", kind: "sale", tenths: -1, key: "tab:0007:2" }];
    expect(pg.sql(append(drop))).toBe("4");
    // The reply was lost and the same attempt comes again: the answer is the same and nothing is booked twice.
    expect(pg.sql(append(drop))).toBe("4");
    expect(pg.sql(append([{ kind: "delivery", tenths: 20, key: "waste-0001" }]))).toBe("1");
    expect(pg.sql("select count(*) from public.pub_stock_moves")).toBe("5");
    expect(pg.sql(append([{ kind: "sale", tenths: -1 }], LATER))).toBe("0");
    expect(pg.sql(append([{ kind: "sale", tenths: -1 }], STAFF, null))).toBe("0");
    for (const refused of [append([{ kind: "delivery", tenths: 0 }]), append([{ kind: "delivery", tenths: -1 }]), append([{ kind: "waste", tenths: 5 }]),
      append([{ kind: "sale", tenths: 0 }]), append([{ kind: "correction", tenths: 0 }]), append([{ kind: "delivery", tenths: 9991 }]),
      append([{ kind: "theft", tenths: -1 }]), append([{ kind: "waste", tenths: -1, order_id: order }]),
      // A move needs a key that names its attempt.
      append([{ kind: "delivery", tenths: 5, key: null }]), append([{ kind: "delivery", tenths: 5, key: "short" }]), append([{ kind: "delivery", tenths: 5, key: "two words here" }]),
      // An `order:` key is the delivery of that order and of no other move: not a delivery by hand, not another order's, and no order under another key.
      append([{ kind: "delivery", tenths: 20, key: "order:b3400000-0000-4000-8000-000000000002" }]), append([{ kind: "waste", tenths: -5, key: `order:${order}` }]),
      append([{ kind: "delivery", tenths: 20, order_id: order, key: "order:b3400000-0000-4000-8000-000000000002" }]), append([{ kind: "delivery", tenths: 20, order_id: order }]),
      asServiceRole(`insert into public.pub_stock_moves (line_id, written_by, kind, tenths, key) values ('${line}', '${STAFF}', 'delivery', 10, 'direct-insert')`),
      asServiceRole("update public.pub_stock_moves set tenths = 1"), asServiceRole("delete from public.pub_stock_moves")]) {
      expect((await pg.attempt(refused)).ok).toBe(false);
    }
    expect(pg.sql(asServiceRole("select string_agg(kind || ':' || trim_scale(tenths), ',' order by seq) from public.pub_stock_moves")))
      .toBe("count:14,delivery:20,waste:-5,sale:-0.113636,correction:2");
    // A move holds six decimals and no more: the table rounds a seventh.
    expect(pg.sql("select numeric_scale::text || ':' || numeric_precision from information_schema.columns where table_name = 'pub_stock_moves' and column_name = 'tenths'")).toBe("6:10");
  });

  it("sums what a line has moved since its last count as lib/pubStock.ts does (0344)", async () => {
    const { movedSinceCount, onHandTenths } = await import("@/lib/pubStock");
    const line = pg.sql(asServiceRole("select id from public.pub_stock_lines where name = 'Stout'"));
    const agrees = () => {
      const held = JSON.parse(pg.sql(asServiceRole(`select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'tenths', tenths) order by seq), '[]'::jsonb)
        from public.pub_stock_moves where line_id = '${line}'`))) as { kind: "count" | "sale"; tenths: number }[];
      // One statement gives the count, the moves after it and the newest move, so the store never joins a count to another count's moves.
      const now = JSON.parse(pg.sql(asServiceRole(`select to_jsonb(h) from public.pub_stock_moved(array['${PUB}'], array['${STAFF}']::uuid[]) h where line_id = '${line}'`))) as
        { count_tenths: number; moved: number; last_move: number };
      expect(now.moved).toBe(movedSinceCount(held));
      expect(String(now.count_tenths)).toBe(pg.sql(asServiceRole("select count_tenths from public.pub_stock_lines where name = 'Stout'")));
      expect(String(now.last_move)).toBe(pg.sql(`select max(seq) from public.pub_stock_moves where line_id = '${line}'`));
      return onHandTenths(now.count_tenths, now.moved);
    };
    expect(agrees()).toBe(31);
    // A count starts again, and the next moves count from it.
    expect(Number(pg.sql(count(line, 6)))).toBeGreaterThan(0);
    expect(agrees()).toBe(6);
    expect(pg.sql(append([{ kind: "sale", tenths: -2.5 }, { kind: "delivery", tenths: 10 }]))).toBe("2");
    expect(agrees()).toBe(14);
  });

  it("refuses a count made on a figure that has since moved (0344)", () => {
    const line = pg.sql(asServiceRole("select id from public.pub_stock_lines where name = 'Stout'"));
    const last = Number(pg.sql(`select max(seq) from public.pub_stock_moves where line_id = '${line}'`));
    // The screen read the line before the last delivery. Its tap would save 6.1 and drop the delivery.
    expect(pg.sql(count(line, 61, STAFF, [STAFF], last - 1))).toBe("0");
    expect(stout()).toBe("6:7.5");
    expect(pg.sql("select count(*) from public.pub_stock_moves")).toBe("8");
    // A count that names the newest move saves, and so does a full count that names none.
    expect(Number(pg.sql(count(line, 15, STAFF, [STAFF], last)))).toBeGreaterThan(last);
    expect(stout()).toBe("15:0");
    expect(Number(pg.sql(count(line, 10)))).toBeGreaterThan(last);
  });

  it("makes a count wait for a delivery on the same line, whatever order the pub's ids come in (0344)", async () => {
    const line = pg.sql(asServiceRole("select id from public.pub_stock_lines where name = 'Stout'"));
    const last = Number(pg.sql(`select max(seq) from public.pub_stock_moves where line_id = '${line}'`));
    // One server saves a delivery and has not committed it. It names the pub's ids in one order.
    const delivery = await hold(appendCall([{ kind: "delivery", tenths: 10 }], STAFF, [STAFF], [PUB, "venue-crown-old"]), "service_role", "commit", pg);
    expect(delivery.said).toBe("1");
    // Another server sends a count from a screen that read the line before the delivery. It names the ids in the other order.
    const counting = pg.sqlAsync(`set application_name = 'stock_count_waits'; ${count(line, 61, STAFF, [STAFF], last, false, ["venue-crown-old", PUB])}`);
    void counting.catch(() => {});
    try {
      await postgresPoll(() => pg.sqlAsync(`select exists(select 1 from pg_stat_activity
        where application_name = 'stock_count_waits' and wait_event_type = 'Lock' and cardinality(pg_blocking_pids(pid)) > 0)`)).toBe("t");
    } finally {
      await delivery.finish();
    }
    // The count reads the delivery when it commits, and is refused. Nothing is dropped.
    expect(await counting).toBe("0");
    expect(stout()).toBe("10:10");
    expect(Number(pg.sql(count(line, 10)))).toBeGreaterThan(last);
  });

  it("keeps a leaver's count and a leaver's delivery, and shows a later operator none of it (0344)", () => {
    const line = pg.sql(asServiceRole("select id from public.pub_stock_lines where name = 'Stout'"));
    const both = [STAFF, LATER];
    // The landlord counted 1.0 above and now takes in two packs. A second member of staff counts 3.0, loses half a pack and takes in one.
    expect(pg.sql(append([{ kind: "delivery", tenths: 20 }]))).toBe("1");
    expect(stout(both)).toBe("10:20");
    expect(Number(pg.sql(count(line, 30, LATER, both)))).toBeGreaterThan(0);
    expect(pg.sql(append([{ kind: "waste", tenths: -5 }, { kind: "delivery", tenths: 10 }], LATER, both))).toBe("2");
    expect(stout(both)).toBe("30:5");
    const moves = pg.sql("select count(*) from public.pub_stock_moves");

    // That person stops running the pub. The line still reads 3.5: the landlord's earlier delivery is not added again.
    expect(stout([STAFF])).toBe("30:5");
    // That person deletes the account. The name leaves the moves and every figure stands.
    pg.sql(`delete from auth.users where id = '${LATER}'`);
    expect(stout([STAFF])).toBe("30:5");
    expect(pg.sql("select count(*) || ':' || count(*) filter (where written_by is null) from public.pub_stock_moves")).toBe(`${moves}:3`);

    // A later operator of the same pub reads no line, so no move. Their line of the same product starts empty.
    pg.sql(`insert into auth.users (id) values ('${NEXT}')`);
    expect(pg.sql(asServiceRole(`select count(*) from public.pub_stock_moved(array['${PUB}'], array['${NEXT}']::uuid[])`))).toBe("0");
    expect(pg.sql(append([{ kind: "sale", tenths: -1 }], NEXT, [NEXT]))).toBe("0");
    expect(pg.sql(add(["Stout"], NEXT, [NEXT]))).toBe("1");
    // Not counted, so it reads no figure.
    expect(stout([NEXT])).toBe("");
    expect(pg.sql(asServiceRole(`select moved || ':' || last_move from public.pub_stock_moved(array['${PUB}'], array['${NEXT}']::uuid[])`))).toBe("0:0");
    // A first count only saves on that line, which has none, and then no second time.
    const theirs = pg.sql(asServiceRole(`select id from public.pub_stock_lines where written_by = '${NEXT}'`));
    expect(Number(pg.sql(count(theirs, 7, NEXT, [NEXT], null, true)))).toBeGreaterThan(0);
    expect(pg.sql(count(theirs, 9, NEXT, [NEXT], null, true))).toBe("-1");
    expect(stout([NEXT])).toBe("7:0");
    // A sale named by product goes to the line the caller reads, never to the earlier operator's.
    expect(pg.sql(append([{ kind: "sale", tenths: -1 }], NEXT, [NEXT]))).toBe("1");
    expect(stout([STAFF])).toBe("30:5");
  });

  it("shows the pub's staff the whole record of a line one of them keeps, and books a product on the line the pub uses (0344)", () => {
    const line = pg.sql(asServiceRole(`select id from public.pub_stock_lines where name = 'Stout' and written_by = '${STAFF}'`));
    const theirs = pg.sql(asServiceRole(`select id from public.pub_stock_lines where written_by = '${NEXT}'`));
    const record = (writers: string[]) => pg.sql(asServiceRole(`select count(*) || ':' || count(*) filter (where m.written_by is null) from public.pub_stock_moves m
      where m.line_id in (select h.line_id from public.pub_stock_moved(array['${PUB}'], ${writersOf(writers)}) h) and m.line_id = '${line}'`));
    // The landlord keeps the line. A new member of staff who joins reads its whole record, with the entries of the person who left.
    const whole = pg.sql(`select count(*) from public.pub_stock_moves where line_id = '${line}'`);
    expect(record([STAFF, NEXT])).toBe(`${whole}:3`);
    // When no keeper of the line runs the pub, the new operator reads none of it.
    expect(record([NEXT])).toBe("0:0");

    // Both lines of the product are readable now. The older line was counted first and the newer line last, so a sale goes to the newer one.
    expect(pg.sql(append([{ kind: "sale", tenths: -1 }], STAFF, [STAFF, NEXT]))).toBe("1");
    expect(pg.sql(`select count(*) from public.pub_stock_moves where line_id = '${theirs}' and kind = 'sale'`)).toBe("2");
    expect(pg.sql(`select count(*) from public.pub_stock_moves where line_id = '${line}'`)).toBe(whole);
    // The pub counts the older line again. It is the one in use, and the next sale goes there.
    expect(Number(pg.sql(count(line, 30, STAFF, [STAFF, NEXT])))).toBeGreaterThan(0);
    expect(pg.sql(append([{ kind: "sale", tenths: -1 }], NEXT, [STAFF, NEXT]))).toBe("1");
    expect(stout([STAFF])).toBe("30:-1");
    expect(pg.sql(`select count(*) from public.pub_stock_moves where line_id = '${theirs}' and kind = 'sale'`)).toBe("2");
  });

  it("saves a count only with its place in the record, so code from before the record gets an error and never a wrong figure (0344)", async () => {
    const line = pg.sql(asServiceRole(`select id from public.pub_stock_lines where name = 'Stout' and written_by = '${STAFF}'`));
    expect(pg.sql(append([{ kind: "delivery", tenths: 20 }]))).toBe("1");
    expect(stout([STAFF])).toBe("30:19");
    // Older code saves a count with a direct update. That would count 1.2 and still add the 1.9 packs since the older count.
    for (const direct of ["count_tenths = 12, counted_at = now()", "count_tenths = 30, counted_at = now()", "count_tenths = 12", "counted_at = now()"]) {
      const refused = await pg.attempt(asServiceRole(`update public.pub_stock_lines set ${direct} where id = '${line}'`));
      expect(`${direct}: ${refused.ok}`).toBe(`${direct}: false`);
      expect(refused.said).toContain("55000");
    }
    expect(stout([STAFF])).toBe("30:19");
    // Any other change to the line saves, and so does the count function.
    pg.sql(asServiceRole(`update public.pub_stock_lines set par_tenths = 30 where id = '${line}'`));
    expect(Number(pg.sql(count(line, 12)))).toBeGreaterThan(0);
    expect(stout([STAFF])).toBe("12:0");
    // A rename clears the count, and its place in the record goes with it. The line reads not counted until the next count.
    pg.sql(asServiceRole(`update public.pub_stock_lines set count_tenths = null, counted_at = null where id = '${line}'`));
    expect(pg.sql(`select counted_seq is null from public.pub_stock_lines where id = '${line}'`)).toBe("t");
    expect(stout([STAFF])).toBe("");
    expect(Number(pg.sql(count(line, 12)))).toBeGreaterThan(0);
    expect(stout([STAFF])).toBe("12:0");
  });

  it("gives a browser role none of the moves, and a move leaves with its line (0344)", async () => {
    const line = pg.sql(asServiceRole("select id from public.pub_stock_lines where name = 'Stout' and written_by = '" + STAFF + "'"));
    for (const [role, sub] of [["anon", null], ["authenticated", STAFF]] as const) {
      for (const statement of ["select * from public.pub_stock_moves", "delete from public.pub_stock_moves", "update public.pub_stock_moves set tenths = 1",
        `insert into public.pub_stock_moves (line_id, written_by, kind, tenths, key) values ('${line}', '${STAFF}', 'delivery', 10, 'browser-insert')`,
        `select public.count_pub_stock_line('${PUB}', array['${PUB}'], array['${STAFF}']::uuid[], '${STAFF}', gen_random_uuid(), 'mild|11 gal keg', 1)`,
        `select public.append_pub_stock_moves('${PUB}', array['${PUB}'], array['${STAFF}']::uuid[], '${STAFF}', '[]'::jsonb)`,
        `select * from public.pub_stock_moved(array['${PUB}'], array['${STAFF}']::uuid[])`]) {
        expect((await pg.attempt(asBrowserRole(role, sub, statement))).ok).toBe(false);
      }
    }
    const others = pg.sql(`select count(*) from public.pub_stock_moves where line_id <> '${line}'`);
    expect(others).toBe("3");
    // An edit that keeps the product and pack keeps the record. A line that becomes another product starts its record again, with its count.
    const edit = (name: string, par: number) => pg.sql(asServiceRole(`select public.edit_pub_stock_line('${line}', array['${PUB}'], array['${STAFF}']::uuid[], '${
      JSON.stringify({ name, pack: "11 gal keg", supplier: "Fennel & Hart", line_key: `${name.toLowerCase()}|11 gal keg`, par_tenths: par, tied: false })}'::jsonb)`));
    const held = () => pg.sql(`select (select count(*) from public.pub_stock_moves where line_id = '${line}') || ':' || coalesce(count_tenths::text, 'none') || ':' || (counted_seq is null)
      from public.pub_stock_lines where id = '${line}'`);
    expect(pg.sql(append([{ kind: "delivery", tenths: 20 }]))).toBe("1");
    const whole = held();
    expect(whole).toMatch(/^[1-9]\d*:12:false$/);
    expect(edit("Stout", 40)).toBe("saved");
    expect(held()).toBe(whole);
    expect(edit("Porter", 40)).toBe("saved");
    expect(held()).toBe("0:none:true");
    expect(pg.sql("select count(*) from public.pub_stock_moves")).toBe(others);
    // A delivery and waste sent for the line as the old product are not booked, as a count for it is not.
    expect(pg.sql(append([{ line_id: line, kind: "delivery", tenths: 10 }, { line_id: line, kind: "waste", tenths: -5 }]))).toBe("0");
    expect(pg.sql(count(line, 9, STAFF, [STAFF], null, false, [PUB], "stout|11 gal keg"))).toBe("");
    expect(held()).toBe("0:none:true");
    // The new product takes its own count and delivery. The old product's delivery is not in its figure.
    expect(Number(pg.sql(count(line, 5)))).toBeGreaterThan(0);
    expect(pg.sql(append([{ line_id: line, line_key: "porter|11 gal keg", kind: "delivery", tenths: 10 }]))).toBe("1");
    const porter = () => pg.sql(asServiceRole(`select h.count_tenths || ':' || trim_scale(h.moved) from public.pub_stock_moved(array['${PUB}'], array['${STAFF}']::uuid[]) h where h.line_id = '${line}'`));
    expect(porter()).toBe("5:10");
    /** The newest move a screen read now. */
    const read = Number(pg.sql(`select max(seq) from public.pub_stock_moves where line_id = '${line}'`));
    // 200 pints from this keg, each the exact pour of 0.113636 tenths. The sum keeps every one. At three decimals each was 0.114 and the sum 22.8.
    expect(pg.sql(append(Array.from({ length: 200 }, (_, pint) => ({ line_id: line, line_key: "porter|11 gal keg", kind: "sale", tenths: -0.113636, key: `tab:0044:${pint}` }))))).toBe("200");
    expect(porter()).toBe("5:-12.7272");
    // A SALE ABOVE ZERO IS A RETURNED SALE: a pint comes off a tab and goes back on the line. A sale of nothing is refused above.
    expect(pg.sql(append([{ line_id: line, line_key: "porter|11 gal keg", kind: "sale", tenths: 0.113636, key: "tab:0044:0:off" }]))).toBe("1");
    expect(porter()).toBe("5:-12.613564");
    // A SALE DOES NOT MAKE A COUNT STALE. The screen read the line 201 sales ago, and its count saves over them.
    const counted = Number(pg.sql(count(line, 9, STAFF, [STAFF], read)));
    expect(counted).toBeGreaterThan(read + 201);
    expect(porter()).toBe("9:0");
    // A delivery still does: a count that names the move before it is refused, with a sale after it or without.
    expect(pg.sql(append([{ line_id: line, line_key: "porter|11 gal keg", kind: "delivery", tenths: 10 }, { line_id: line, line_key: "porter|11 gal keg", kind: "sale", tenths: -0.113636, key: "tab:0045:0" }]))).toBe("2");
    expect(pg.sql(count(line, 8, STAFF, [STAFF], counted))).toBe("0");
    expect(porter()).toBe("9:9.886364");
    // A LINE BOOKS A COUNT ONCE FOR EACH KEY. The count of 8 names the newest move and a key, and saves.
    const newest = () => Number(pg.sql(`select max(seq) from public.pub_stock_moves where line_id = '${line}'`));
    const record = () => Number(pg.sql(`select count(*) from public.pub_stock_moves where line_id = '${line}'`));
    const seen = newest();
    const keyed = (tenths: number, tried: string, onlyUncounted = false) => count(line, tenths, STAFF, [STAFF], seen, onlyUncounted, [PUB], null, tried);
    expect(Number(pg.sql(keyed(8, "count:attempt-0001")))).toBe(seen + 1);
    expect(porter()).toBe("8:0");
    expect(pg.sql(`select kind || ':' || trim_scale(tenths) || ':' || key from public.pub_stock_moves where line_id = '${line}' order by seq desc limit 1`)).toBe("count:8:count:attempt-0001");
    // Its answer is lost. Five pints sell and a keg comes in. The same key again writes nothing and answers the line's
    // newest move, as a count that saved does: not 0, though a delivery came after the move it names.
    expect(pg.sql(append([...Array.from({ length: 5 }, (_, pint) => ({ line_id: line, line_key: "porter|11 gal keg", kind: "sale", tenths: -0.113636, key: `tab:0046:${pint}` })),
      { line_id: line, line_key: "porter|11 gal keg", kind: "delivery", tenths: 10 }]))).toBe("6");
    const booked = record();
    expect(Number(pg.sql(keyed(8, "count:attempt-0001")))).toBe(newest());
    // Also when the caller wants only a first count: the attempt it already holds comes before that rule.
    expect(Number(pg.sql(keyed(8, "count:attempt-0001", true)))).toBe(newest());
    expect(record()).toBe(booked);
    expect(porter()).toBe("8:9.43182");
    // A new key on the old move is a new count, and it is refused: 0 always means that nothing was saved.
    expect(pg.sql(keyed(7, "count:attempt-0002"))).toBe("0");
    expect(record()).toBe(booked);
    // A count takes only a `count:` key, and no other move takes one: not a new one, and not one a count holds.
    expect((await pg.attempt(count(line, 7, STAFF, [STAFF], null, false, [PUB], null, "attempt-0003"))).ok).toBe(false);
    for (const taken of ["count:attempt-0001", "count:attempt-0004"]) {
      expect((await pg.attempt(append([{ line_id: line, line_key: "porter|11 gal keg", kind: "delivery", tenths: 10, key: taken }]))).ok).toBe(false);
    }
    expect(record()).toBe(booked);
    // Waste never adds and a delivery never takes away, as before.
    expect((await pg.attempt(append([{ line_id: line, line_key: "porter|11 gal keg", kind: "waste", tenths: 5 }]))).ok).toBe(false);
    // Removing a line removes its moves and no other line's.
    pg.sql(asServiceRole(`delete from public.pub_stock_lines where id = '${line}'`));
    expect(pg.sql("select count(*) from public.pub_stock_moves")).toBe(others);
  });

  it("reads no sum for a line with no count, whatever it has moved, and sums from the count once it has one (0344)", () => {
    const others = pg.sql("select count(*) from public.pub_stock_moves");
    expect(pg.sql(add(["Mild"], STAFF, [STAFF]))).toBe("1");
    const line = pg.sql(asServiceRole("select id from public.pub_stock_lines where name = 'Mild'"));
    const mild = () => pg.sql(asServiceRole(`select coalesce(count_tenths::text, 'none') || ':' || trim_scale(moved) || ':' || (last_move = (select max(seq) from public.pub_stock_moves where line_id = '${line}'))
      from public.pub_stock_moved(array['${PUB}'], array['${STAFF}']::uuid[]) where line_id = '${line}'`));
    // A sheet can only initialise an untouched line. A sale still allows a manual count.
    expect(pg.sql(append([{ line_id: line, line_key: "mild|11 gal keg", kind: "sale", tenths: -0.5 }]))).toBe("1");
    expect(pg.sql(count(line, 15, STAFF, [STAFF], 0, true))).toBe("0");
    // Two kegs arrive before the first count. The line has no figure, so nothing is summed. Its newest move still reads.
    expect(pg.sql(append([{ line_id: line, line_key: "mild|11 gal keg", kind: "delivery", tenths: 20 }]))).toBe("1");
    expect(mild()).toBe("none:0:true");
    // The first count starts the sum. The delivery before it is not in it, and a sale after it is.
    expect(Number(pg.sql(count(line, 5)))).toBeGreaterThan(0);
    expect(mild()).toBe("5:0:true");
    expect(pg.sql(append([{ line_id: line, line_key: "mild|11 gal keg", kind: "sale", tenths: -0.5 }]))).toBe("1");
    expect(mild()).toBe("5:-0.5:true");
    pg.sql(asServiceRole(`delete from public.pub_stock_lines where id = '${line}'`));
    expect(pg.sql("select count(*) from public.pub_stock_moves")).toBe(others);
  });

  it("books only lines locked when the delivery began", async () => {
    pg.sql(add(["First"], STAFF, [STAFF]));
    const first = await hold("select id from public.pub_stock_lines where name = 'First' for update", "service_role", "commit", pg);
    const delivery = pg.sqlAsync(`set application_name = 'delivery_waits'; ${append([
      { line_key: "first|11 gal keg", kind: "delivery", tenths: 10 },
      { line_key: "second|11 gal keg", kind: "delivery", tenths: 10 },
    ])}`);
    void delivery.catch(() => {});
    try {
      await postgresPoll(() => pg.sqlAsync(`select exists(select 1 from pg_stat_activity
        where application_name = 'delivery_waits' and wait_event_type = 'Lock' and cardinality(pg_blocking_pids(pid)) > 0)`)).toBe("t");
      expect(pg.sql(add(["Second"], STAFF, [STAFF]))).toBe("1");
    } finally {
      await first.finish();
    }
    const booked = await delivery;
    pg.sql("delete from public.pub_stock_lines where name in ('First', 'Second')");
    expect(booked).toBe("1");
  });

  it("rolls back to a database the store reads as not ready, and applies again", async () => {
    const { stockNotReady } = await import("@/lib/pubStockStore");
    // 0344 goes first. The list keeps its last count, and a count still saves the way it did before the moves.
    pg.applyFile(resolve(MIGRATIONS, "rollback/20261228100000_0344_pub_stock_moves_rollback.sql"));
    expect(stockNotReady(new Error(pg.expectRefusal(asServiceRole("select * from public.pub_stock_moves"))))).toBe(true);
    expect(pg.expectRefusal(append([{ kind: "delivery", tenths: 10 }]))).toMatch(/append_pub_stock_moves.* does not exist/);
    expect(pg.expectRefusal(asServiceRole("select counted_seq from public.pub_stock_lines"))).toMatch(/counted_seq.* does not exist/);
    pg.sql(asServiceRole("update public.pub_stock_lines set count_tenths = 9, counted_at = now()"));
    expect(pg.sql(asServiceRole("select distinct count_tenths from public.pub_stock_lines"))).toBe("9");
    pg.applyFile(resolve(MIGRATIONS, "20261228100000_0344_pub_stock_moves.sql"));
    expect(pg.sql(asServiceRole("select count(*) from public.pub_stock_moves"))).toBe("0");
    pg.applyFile(resolve(MIGRATIONS, "rollback/20261228100000_0344_pub_stock_moves_rollback.sql"));
    pg.applyFile(resolve(MIGRATIONS, "rollback/20261227130000_0333_pub_stock_lines_rollback.sql"));
    expect(stockNotReady(new Error(pg.expectRefusal(asServiceRole("select * from public.pub_stock_lines"))))).toBe(true);
    pg.applyFile(resolve(MIGRATIONS, "20261227130000_0333_pub_stock_lines.sql"));
    expect(pg.sql(asServiceRole("select count(*) from public.pub_stock_lines"))).toBe("0");
  });
});
