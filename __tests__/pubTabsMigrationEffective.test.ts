// Migration 0341 on real PostgreSQL: only the service role reads a pub's tabs,
// a tab opens only through the function that holds the limit and changes only
// through the function that checks its state and its revision, two changes at
// once never both win, an attempt sent twice is written once, a line holds a
// drink and nothing else, a tab leaves with the account that opened it, and the
// rollback leaves a database the store reads as "not ready".
// Migration 0344: a closed tab is marked once when its sale is on the stock
// record, only through its function, and its rollback leaves tabs the store
// reads as "nothing to book".

import { resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { changeTab, type TabChange, type TabStatus } from "@/lib/pubTabs";

import { asBrowserRole, asServiceRole, postgresSkipReason, startMigratedPostgres, type PostgresSession } from "./helpers/postgres";

vi.mock("server-only", () => ({}));

const USER = "a3410000-0000-4000-8000-000000000001";
const STAFF = "a3410000-0000-4000-8000-000000000002";
const LATER = "a3410000-0000-4000-8000-000000000003";
const PUB = "venue-crown";
const MIGRATIONS = resolve(process.cwd(), "supabase/migrations");
const ROUND = [{ field: "Guinness, pint", name: "Guinness", quantity: 2, unitPence: 620 }];

let pg: PostgresSession;
const writers = (accounts: string[]) => `array['${accounts.join("','")}']::uuid[]`;
let made = 0;
/** A key for one attempt. A test that sends an attempt twice makes the key once and passes it to both. */
const key = () => `a3410000-0000-4000-9000-${String(made += 1).padStart(12, "0")}`;
/** The id of the tab the pub opened, or "" when it opened none. */
const open = (label: string, by = USER, runs = [USER, STAFF], max: number | null = 80, attempt: string | null = key()) => asServiceRole(
  `select id from public.open_pub_tab('${PUB}', array['${PUB}'], ${writers(runs)}, '${by}', '${label}', ${max}, ${attempt ? `'${attempt}'` : "null"})`);
/** "<outcome>:<revision>:<status>", or "" when the pub holds no such tab. */
const change = (id: string, revision: number, status: string, lines: unknown = ROUND, runs = [USER, STAFF], attempt: string | null = key()) => asServiceRole(
  `select (c->>'outcome') || ':' || (c->'tab'->>'revision') || ':' || (c->'tab'->>'status')
   from public.change_pub_tab(array['${PUB}'], ${writers(runs)}, '${id}', ${revision}, '${status}', '${JSON.stringify(lines)}'::jsonb, ${attempt ? `'${attempt}'` : "null"}) c`);
const insert = `insert into public.pub_tabs (venue_id, written_by, label, open_key) values ('${PUB}', '${USER}', 'Bar', gen_random_uuid())`;
const held = (id: string) => pg.sql(asServiceRole(`select revision || ':' || status || ':' || lines::text from public.pub_tabs where id = '${id}'`));

beforeAll(async () => {
  if (postgresSkipReason()) return;
  pg = await startMigratedPostgres({ label: "pub-tabs-0341", database: "pubmax_pub_tabs_0341" });
  pg.sql(`insert into auth.users (id) values ('${USER}'), ('${STAFF}'), ('${LATER}')`);
}, 300_000);
afterAll(async () => { await pg?.stop(); });

describe.skipIf(postgresSkipReason())("a pub's tabs (0341)", () => {
  it("opens a tab, takes rounds at the revision the caller read, and hands a stale caller the tab as it stands", () => {
    const id = pg.sql(open("Table 4"));
    expect(pg.sql(asServiceRole("select label || ':' || status || ':' || source || ':' || revision || ':' || lines::text || ':' || (closed_at is null) from public.pub_tabs")))
      .toBe("Table 4:open:app:0:[]:true");
    expect(pg.sql(change(id, 0, "open"))).toBe("saved:1:open");
    // A second phone that still holds revision 0 changes nothing. The phone that holds the latest revision does.
    expect(pg.sql(change(id, 0, "open", []))).toBe("conflict:1:open");
    expect(pg.sql(change(id, 0, "void"))).toBe("conflict:1:open");
    expect(pg.sql(change(id, 1, "open", [...ROUND, { field: "House red, 175 ml", name: "House red", quantity: 1, unitPence: 750 }]))).toBe("saved:2:open");
    expect(pg.sql(asServiceRole(`select jsonb_array_length(lines) || ':' || (lines->0->>'unitPence') from public.pub_tabs where id = '${id}'`))).toBe("2:620");
    // A close keeps the lines it had, whatever the call carries, and stamps the time.
    expect(pg.sql(change(id, 2, "closed", []))).toBe("saved:3:closed");
    expect(pg.sql(asServiceRole(`select jsonb_array_length(lines) || ':' || (closed_at is not null) from public.pub_tabs where id = '${id}'`))).toBe("2:true");
    // An id that names nothing, and a tab of accounts that do not run the pub, answer alike.
    expect(pg.sql(change("a3410000-0000-4000-8000-00000000000f", 0, "void"))).toBe("");
    expect(pg.sql(change(id, 3, "void", ROUND, [LATER]))).toBe("");
  });

  it("moves a tab only as the app's own rule does: from open, and never out of closed or void", () => {
    const event: Record<TabStatus, TabChange> = { open: { type: "add", lines: ROUND }, closed: { type: "close" }, void: { type: "void" } };
    for (const from of ["open", "closed", "void"] as const) {
      for (const to of ["open", "closed", "void"] as const) {
        const id = pg.sql(open(`${from} to ${to}`));
        if (from !== "open") expect(pg.sql(change(id, 0, from))).toBe(`saved:1:${from}`);
        const revision = from === "open" ? 0 : 1;
        const tab = { status: from, lines: [] };
        const moves = changeTab(tab, event[to]) !== tab;
        expect(pg.sql(change(id, revision, to))).toBe(moves ? `saved:${revision + 1}:${to}` : `conflict:${revision}:${from}`);
      }
    }
    pg.sql(`delete from public.pub_tabs where label like '% to %'`);
  });

  it("lets one of two changes at once win, and keeps the open tabs of a pub at the limit", async () => {
    const id = pg.sql(open("Bar"));
    const answers = await pg.concurrentResults([change(id, 0, "open"), change(id, 0, "closed")]);
    expect(answers.map((answer) => answer.split(":")[0]).sort()).toEqual(["conflict", "saved"]);
    expect(pg.sql(asServiceRole(`select revision from public.pub_tabs where id = '${id}'`))).toBe("1");
    pg.sql(`delete from public.pub_tabs`);

    // Room for two: of three requests at once, two open a tab. An account that does not run the pub opens none.
    const opened = await pg.concurrentResults(["Table 1", "Table 2", "Table 3"].map((label) => open(label, USER, [USER, STAFF], 2)));
    expect(opened.filter(Boolean)).toHaveLength(2);
    expect(pg.sql(open("Table 9", LATER, [USER, STAFF], 80))).toBe("");
    expect(pg.sql(open("Table 9", STAFF, [USER, STAFF], 2))).toBe("");
    // A closed tab leaves room. The later operator starts from nothing: the earlier tabs are not counted against it.
    expect(pg.sql(change(opened.find(Boolean)!, 0, "closed"))).toBe("saved:1:closed");
    expect(pg.sql(open("Table 9", STAFF, [USER, STAFF], 2))).not.toBe("");
    expect(pg.sql(open("Table 1", LATER, [LATER], 1))).not.toBe("");
    expect(pg.sql(open("Table 2", LATER, [LATER], 1))).toBe("");
    expect(pg.sql("select count(*) filter (where status = 'open') || ':' || count(*) from public.pub_tabs")).toBe("3:4");
  });

  it("writes an attempt that is sent twice once, whatever another phone did between the two sends", async () => {
    pg.sql(`delete from public.pub_tabs`);
    // The reply to the first open is lost and the phone sends it again: one "Table 4", also when the pub is full by then.
    const opening = key();
    const id = pg.sql(open("Table 4", USER, [USER, STAFF], 1, opening));
    expect(pg.sql(open("Table 4", USER, [USER, STAFF], 1, opening))).toBe(id);
    expect(pg.sql(open("Table 4", STAFF, [USER, STAFF], 1, opening))).toBe(id);
    expect(pg.sql(open("Table 5", USER, [USER, STAFF], 1))).toBe("");
    expect((await pg.concurrentResults([1, 2].map(() => open("Bar", USER, [USER, STAFF], 80, "a3410000-0000-4000-9000-0000000000aa")))).reduce((a, b) => (a === b ? a : ""))).not.toBe("");
    expect(pg.sql("select count(*) from public.pub_tabs")).toBe("2");
    // The key belongs to the pub that used it. Another operator's attempt with the same key opens its own tab.
    expect(pg.sql(open("Table 4", LATER, [LATER], 80, opening))).not.toBe(id);
    expect(pg.sql(open("Table 4", USER, [USER, STAFF], 80, null))).toBe("");

    // A round goes on, its reply is lost, and another phone adds wine before the first phone sends the round again.
    const round = key();
    const wine = { field: "House red, 175 ml", name: "House red", quantity: 1, unitPence: 750 };
    expect(pg.sql(change(id, 0, "open", ROUND, [USER, STAFF], round))).toBe("saved:1:open");
    expect(pg.sql(change(id, 1, "open", [...ROUND, wine]))).toBe("saved:2:open");
    const both = held(id);
    for (const revision of [0, 1, 2]) expect(pg.sql(change(id, revision, "open", [{ ...ROUND[0], quantity: 4 }], [USER, STAFF], round))).toBe("repeated:2:open");
    expect(held(id)).toBe(both);
    // A change that lost to another phone took nothing, so its key is still free for the same round at the revision it was handed.
    const lost = key();
    expect(pg.sql(change(id, 0, "open", ROUND, [USER, STAFF], lost))).toBe("conflict:2:open");
    expect(pg.sql(change(id, 2, "open", [...ROUND, wine], [USER, STAFF], lost))).toBe("saved:3:open");
    // The same attempt from two connections at once is one change.
    const twice = key();
    const answers = await pg.concurrentResults([1, 2].map(() => change(id, 3, "open", ROUND, [USER, STAFF], twice)));
    expect(answers.sort()).toEqual(["repeated:4:open", "saved:4:open"]);

    // A tab remembers its latest 32 changes. An older key reads as a stale change, which also writes nothing.
    const keys = Array.from({ length: 40 }, key);
    keys.forEach((attempt, at) => expect(pg.sql(change(id, 4 + at, "open", ROUND, [USER, STAFF], attempt))).toBe(`saved:${5 + at}:open`));
    expect(pg.sql(`select cardinality(change_keys) from public.pub_tabs where id = '${id}'`)).toBe("32");
    expect(pg.sql(change(id, 4, "open", ROUND, [USER, STAFF], keys[7]))).toBe("conflict:44:open");
    expect(pg.sql(change(id, 4, "open", ROUND, [USER, STAFF], keys[8]))).toBe("repeated:44:open");
    // A close that is sent twice closes once, and answers the closed tab both times.
    const closing = key();
    expect(pg.sql(change(id, 44, "closed", [], [USER, STAFF], closing))).toBe("saved:45:closed");
    expect(pg.sql(change(id, 44, "closed", [], [USER, STAFF], closing))).toBe("repeated:45:closed");
    expect((await pg.attempt(change(id, 45, "void", [], [USER, STAFF], null))).ok).toBe(false);
    pg.sql(`delete from public.pub_tabs`);
  });

  it("holds a line to a drink, a whole quantity and a price in pence, and nothing else", async () => {
    const id = pg.sql(open("Snug", LATER, [LATER]));
    const line = { field: "Guinness, pint", name: "Guinness", quantity: 2, unitPence: 620 };
    const guest = { guest: "Sam Smith, 07700 900123" };
    const refused: unknown[][] = [
      [{ field: "x", name: "x", quantity: -5, unitPence: 900000000000 }, 7, "text", guest],
      [7], ["text"], [null], [[line]], [guest], [{ ...line, ...guest }], [{ field: line.field, name: line.name, quantity: 2 }],
      [{ ...line, field: "" }], [{ ...line, field: "x".repeat(61) }], [{ ...line, name: "" }], [{ ...line, name: "x".repeat(61) }],
      [{ ...line, field: 4 }], [{ ...line, name: null }],
      ...[-5, 0, 1000, 1.5, "2", null].map((quantity) => [{ ...line, quantity }]),
      ...[-1, 50001, 900000000000, 6.2, "620", null].map((unitPence) => [{ ...line, unitPence }]),
      [line, { ...line, quantity: 0 }],
    ];
    // A line of one megabyte is built in the database, as a caller with the server key could send it.
    const megabyte = (part: string) => `jsonb_build_array('${JSON.stringify(line)}'::jsonb || jsonb_build_object('${part}', repeat('x', 1048576)))`;
    for (const lines of [...refused.map((value) => `'${JSON.stringify(value)}'::jsonb`), megabyte("field"), megabyte("name")]) {
      const direct = await pg.attempt(`update public.pub_tabs set lines = ${lines} where id = '${id}'`);
      const called = await pg.attempt(asServiceRole(
        `select public.change_pub_tab(array['${PUB}'], ${writers([LATER])}, '${id}', 0, 'open', ${lines}, gen_random_uuid())`));
      for (const answer of [direct, called]) expect(answer.ok ? "written" : answer.said, lines.slice(0, 120)).toContain("pub_tabs_lines_check");
    }
    expect(pg.sql(`select revision || ':' || lines::text from public.pub_tabs where id = '${id}'`)).toBe("0:[]");
    // The edges of what a line may hold are let in.
    const edges = [{ field: "x".repeat(60), name: "y".repeat(60), quantity: 999, unitPence: 50000 }, { ...line, quantity: 1, unitPence: 0 }];
    expect(pg.sql(change(id, 0, "open", edges, [LATER]))).toBe("saved:1:open");
    expect(pg.sql(change(id, 1, "open", Array.from({ length: 60 }, () => line), [LATER]))).toBe("saved:2:open");
    expect((await pg.attempt(change(id, 2, "open", Array.from({ length: 61 }, () => line), [LATER]))).ok).toBe(false);
    pg.sql(`delete from public.pub_tabs where id = '${id}'`);
  });

  it("refuses a row the rules do not allow, and a direct write by the server role", async () => {
    const id = pg.sql(open("Garden", LATER, [LATER], 80));
    const set = (assignment: string) => `update public.pub_tabs set ${assignment} where id = '${id}'`;
    for (const refused of [set("status = 'paid'"), set("status = 'closed'"), set("closed_at = now()"), set("source = 'till'"), set("label = ''"),
      set("label = repeat('x', 25)"), set(`lines = '{"field":"Guinness"}'`), set("lines = null"), set("revision = -1"), set("open_key = null"),
      set("change_keys = (select array_agg(gen_random_uuid()) from generate_series(1, 33))"),
      asServiceRole(insert), asServiceRole(set("label = 'Bar'")), asServiceRole("delete from public.pub_tabs"),
      asServiceRole(`select public.pub_tab_lines_valid('[]'::jsonb)`),
      change(id, 0, "paid", ROUND, [LATER]), change(id, 0, "open", null, [LATER])]) {
      expect((await pg.attempt(refused)).ok).toBe(false);
    }
    expect(pg.sql(`select label || ':' || status || ':' || revision from public.pub_tabs where id = '${id}'`)).toBe("Garden:open:0");
    // A caller that names no limit gets the limit of 80, not a pub with no limit.
    pg.sql(`delete from public.pub_tabs`);
    expect(pg.sql(asServiceRole(`select count(*) from generate_series(1, 85) n,
      lateral public.open_pub_tab('${PUB}', array['${PUB}'], ${writers([LATER])}, '${LATER}', 'Table ' || n, null, gen_random_uuid())`))).toBe("80");
    pg.sql(`delete from public.pub_tabs where label <> 'Table 1'`);
  });

  it("gives a browser role nothing", async () => {
    const id = pg.sql("select id from public.pub_tabs limit 1");
    const before = pg.sql("select count(*) || ':' || sum(revision) from public.pub_tabs");
    for (const [role, sub] of [["anon", null], ["authenticated", USER]] as const) {
      for (const statement of ["select * from public.pub_tabs", "delete from public.pub_tabs", "update public.pub_tabs set label = 'Bar'", insert,
        `select * from public.open_pub_tab('${PUB}', array['${PUB}'], ${writers([USER])}, '${USER}', 'Bar', 80, gen_random_uuid())`,
        `select public.change_pub_tab(array['${PUB}'], ${writers([USER, STAFF, LATER])}, '${id}', 0, 'void', null, gen_random_uuid())`,
        `select public.mark_pub_tab_stock_booked(array['${PUB}'], ${writers([USER, STAFF, LATER])}, '${id}')`,
        `select public.pub_tab_lines_valid('[]'::jsonb)`]) {
        expect((await pg.attempt(asBrowserRole(role, sub, statement))).ok).toBe(false);
      }
    }
    expect(pg.sql("select count(*) || ':' || sum(revision) from public.pub_tabs")).toBe(before);
  });

  it("says once that a closed tab's sale is booked, and only for the pub that holds the tab (0344)", async () => {
    const mark = (id: string, runs = [USER, STAFF], venue = PUB) => asServiceRole(`select public.mark_pub_tab_stock_booked(array['${venue}'], ${writers(runs)}, '${id}')`);
    const booked = (id: string) => pg.sql(`select coalesce(stock_booked_at::text, 'due') from public.pub_tabs where id = '${id}'`);
    const [stillOpen, closed, voided] = ["Stock open", "Stock closed", "Stock void"].map((label) => pg.sql(open(label))) as [string, string, string];
    expect(pg.sql(change(closed, 0, "closed"))).toBe("saved:1:closed");
    expect(pg.sql(change(voided, 0, "void"))).toBe("saved:1:void");
    // A tab that is open or void is never marked. Nor is a tab of another pub, or of accounts that do not run this one.
    for (const attempt of [mark(stillOpen), mark(voided), mark(closed, [LATER]), mark(closed, [USER, STAFF], "venue-rival")]) pg.sql(attempt);
    expect([stillOpen, closed, voided].map(booked)).toEqual(["due", "due", "due"]);
    pg.sql(mark(closed));
    const at = booked(closed);
    expect(at).not.toBe("due");
    pg.sql(mark(closed));
    expect(booked(closed)).toBe(at);
    // The answer of a change carries the fact. That is how the app knows a close that arrives again is still due.
    expect(pg.sql(asServiceRole(`select (c->>'outcome') || ':' || ((c->'tab'->>'stock_booked_at') is not null)
      from public.change_pub_tab(array['${PUB}'], ${writers([USER, STAFF])}, '${closed}', 1, 'void', null, gen_random_uuid()) c`))).toBe("conflict:true");
    // The server role cannot set it another way, and no writer can set it on a tab that is not closed.
    for (const refused of [asServiceRole(`update public.pub_tabs set stock_booked_at = now() where id = '${closed}'`),
      `update public.pub_tabs set stock_booked_at = now() where id = '${stillOpen}'`]) {
      expect((await pg.attempt(refused)).ok).toBe(false);
    }
  });

  it("rolls 0344 back to tabs with no stock fact, and marks every closed tab when it applies again", () => {
    const due = pg.sql(open("Stock due"));
    expect(pg.sql(change(due, 0, "closed"))).toBe("saved:1:closed");
    pg.applyFile(resolve(MIGRATIONS, "rollback/20261227230000_0344_pub_tab_stock_booked_rollback.sql"));
    // The store reads this refusal as "before 0344", asks again without the column and books nothing.
    expect(pg.expectRefusal(asServiceRole("select stock_booked_at from public.pub_tabs"))).toContain("stock_booked_at");
    expect(pg.sql(asServiceRole(`select (c->>'outcome') || ':' || (c->'tab' ? 'stock_booked_at')
      from public.change_pub_tab(array['${PUB}'], ${writers([USER, STAFF])}, '${due}', 1, 'void', null, gen_random_uuid()) c`))).toBe("conflict:false");
    pg.applyFile(resolve(MIGRATIONS, "20261227230000_0344_pub_tab_stock_booked.sql"));
    // A tab that closed before the migration is never booked: a count since then already holds what it poured.
    expect(pg.sql("select string_agg(label || ':' || (stock_booked_at is not null), ', ' order by label) from public.pub_tabs where label like 'Stock %'"))
      .toBe("Stock closed:true, Stock due:true, Stock open:false, Stock void:false");
    pg.sql("delete from public.pub_tabs where label like 'Stock %'");
  });

  it("leaves with the account: deleting the auth user erases the tabs it opened and nobody else's", () => {
    for (const by of [USER, STAFF]) pg.sql(open("Bar", by));
    pg.sql(`delete from auth.users where id = '${USER}'`);
    expect(pg.sql("select string_agg(distinct written_by::text, ',' order by written_by::text) from public.pub_tabs")).toBe(`${STAFF},${LATER}`);
  });

  it("rolls back to a database the store reads as not ready, and applies again", async () => {
    const { tabsNotReady } = await import("@/lib/pubTabsStore");
    pg.applyFile(resolve(MIGRATIONS, "rollback/20261227230000_0344_pub_tab_stock_booked_rollback.sql"));
    pg.applyFile(resolve(MIGRATIONS, "rollback/20261227200000_0341_pub_tabs_rollback.sql"));
    expect(tabsNotReady(new Error(pg.expectRefusal(asServiceRole("select * from public.pub_tabs"))))).toBe(true);
    pg.applyFile(resolve(MIGRATIONS, "20261227200000_0341_pub_tabs.sql"));
    pg.applyFile(resolve(MIGRATIONS, "20261227230000_0344_pub_tab_stock_booked.sql"));
    expect(pg.sql(asServiceRole("select count(*) || ':' || count(stock_booked_at) from public.pub_tabs"))).toBe("0:0");
  });
});
