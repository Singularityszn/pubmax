// Migration 0341 on real PostgreSQL: only the service role reads a pub's tabs,
// a tab opens only through the function that holds the limit and changes only
// through the function that checks its state and its revision, two changes at
// once never both win, a tab leaves with the account that opened it, and the
// rollback leaves a database the store reads as "not ready".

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
/** The id of the tab the pub opened, or "" when it opened none. */
const open = (label: string, by = USER, runs = [USER, STAFF], max = 80) => asServiceRole(
  `select id from public.open_pub_tab('${PUB}', array['${PUB}'], ${writers(runs)}, '${by}', '${label}', ${max})`);
/** "true:<revision>:<status>", "false:<revision>:<status>" or "" when the pub holds no such tab. */
const change = (id: string, revision: number, status: string, lines: unknown = ROUND, runs = [USER, STAFF]) => asServiceRole(
  `select (c->>'changed') || ':' || (c->'tab'->>'revision') || ':' || (c->'tab'->>'status')
   from public.change_pub_tab(array['${PUB}'], ${writers(runs)}, '${id}', ${revision}, '${status}', '${JSON.stringify(lines)}'::jsonb) c`);
const insert = `insert into public.pub_tabs (venue_id, written_by, label) values ('${PUB}', '${USER}', 'Bar')`;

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
    expect(pg.sql(change(id, 0, "open"))).toBe("true:1:open");
    // A second phone that still holds revision 0 changes nothing. The phone that holds the latest revision does.
    expect(pg.sql(change(id, 0, "open", []))).toBe("false:1:open");
    expect(pg.sql(change(id, 0, "void"))).toBe("false:1:open");
    expect(pg.sql(change(id, 1, "open", [...ROUND, { field: "House red, 175 ml", name: "House red", quantity: 1, unitPence: 750 }]))).toBe("true:2:open");
    expect(pg.sql(asServiceRole(`select jsonb_array_length(lines) || ':' || (lines->0->>'unitPence') from public.pub_tabs where id = '${id}'`))).toBe("2:620");
    // A close keeps the lines it had, whatever the call carries, and stamps the time.
    expect(pg.sql(change(id, 2, "closed", []))).toBe("true:3:closed");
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
        if (from !== "open") expect(pg.sql(change(id, 0, from))).toBe(`true:1:${from}`);
        const revision = from === "open" ? 0 : 1;
        const tab = { status: from, lines: [] };
        const moves = changeTab(tab, event[to]) !== tab;
        expect(pg.sql(change(id, revision, to))).toBe(moves ? `true:${revision + 1}:${to}` : `false:${revision}:${from}`);
      }
    }
    pg.sql(`delete from public.pub_tabs where label like '% to %'`);
  });

  it("lets one of two changes at once win, and keeps the open tabs of a pub at the limit", async () => {
    const id = pg.sql(open("Bar"));
    const answers = await pg.concurrentResults([change(id, 0, "open"), change(id, 0, "closed")]);
    expect(answers.map((answer) => answer.split(":")[0]).sort()).toEqual(["false", "true"]);
    expect(pg.sql(asServiceRole(`select revision from public.pub_tabs where id = '${id}'`))).toBe("1");
    pg.sql(`delete from public.pub_tabs`);

    // Room for two: of three requests at once, two open a tab. An account that does not run the pub opens none.
    const opened = await pg.concurrentResults(["Table 1", "Table 2", "Table 3"].map((label) => open(label, USER, [USER, STAFF], 2)));
    expect(opened.filter(Boolean)).toHaveLength(2);
    expect(pg.sql(open("Table 9", LATER, [USER, STAFF], 80))).toBe("");
    expect(pg.sql(open("Table 9", STAFF, [USER, STAFF], 2))).toBe("");
    // A closed tab leaves room. The later operator starts from nothing: the earlier tabs are not counted against it.
    expect(pg.sql(change(opened.find(Boolean)!, 0, "closed"))).toBe("true:1:closed");
    expect(pg.sql(open("Table 9", STAFF, [USER, STAFF], 2))).not.toBe("");
    expect(pg.sql(open("Table 1", LATER, [LATER], 1))).not.toBe("");
    expect(pg.sql(open("Table 2", LATER, [LATER], 1))).toBe("");
    expect(pg.sql("select count(*) filter (where status = 'open') || ':' || count(*) from public.pub_tabs")).toBe("3:4");
  });

  it("refuses a row the rules do not allow, and a direct write by the server role", async () => {
    const id = pg.sql(open("Garden", LATER, [LATER], 80));
    const set = (assignment: string) => `update public.pub_tabs set ${assignment} where id = '${id}'`;
    for (const refused of [set("status = 'paid'"), set("status = 'closed'"), set("closed_at = now()"), set("source = 'till'"), set("label = ''"),
      set("label = repeat('x', 25)"), set(`lines = '{"field":"Guinness"}'`), set("lines = (select jsonb_agg(n) from generate_series(1, 61) n)"), set("revision = -1"),
      asServiceRole(insert), asServiceRole(set("label = 'Bar'")), asServiceRole("delete from public.pub_tabs"),
      change(id, 0, "paid", ROUND, [LATER]), change(id, 0, "open", null, [LATER])]) {
      expect((await pg.attempt(refused)).ok).toBe(false);
    }
    expect(pg.sql(`select label || ':' || status || ':' || revision from public.pub_tabs where id = '${id}'`)).toBe("Garden:open:0");
  });

  it("gives a browser role nothing", async () => {
    const id = pg.sql("select id from public.pub_tabs limit 1");
    const before = pg.sql("select count(*) || ':' || sum(revision) from public.pub_tabs");
    for (const [role, sub] of [["anon", null], ["authenticated", USER]] as const) {
      for (const statement of ["select * from public.pub_tabs", "delete from public.pub_tabs", "update public.pub_tabs set label = 'Bar'", insert,
        `select * from public.open_pub_tab('${PUB}', array['${PUB}'], ${writers([USER])}, '${USER}', 'Bar', 80)`,
        `select public.change_pub_tab(array['${PUB}'], ${writers([USER, STAFF, LATER])}, '${id}', 0, 'void', null)`]) {
        expect((await pg.attempt(asBrowserRole(role, sub, statement))).ok).toBe(false);
      }
    }
    expect(pg.sql("select count(*) || ':' || sum(revision) from public.pub_tabs")).toBe(before);
  });

  it("leaves with the account: deleting the auth user erases the tabs it opened and nobody else's", () => {
    pg.sql(`delete from auth.users where id = '${USER}'`);
    expect(pg.sql("select string_agg(distinct written_by::text, ',' order by written_by::text) from public.pub_tabs")).toBe(`${STAFF},${LATER}`);
  });

  it("rolls back to a database the store reads as not ready, and applies again", async () => {
    const { tabsNotReady } = await import("@/lib/pubTabsStore");
    pg.applyFile(resolve(MIGRATIONS, "rollback/20261227200000_0341_pub_tabs_rollback.sql"));
    expect(tabsNotReady(new Error(pg.expectRefusal(asServiceRole("select * from public.pub_tabs"))))).toBe(true);
    pg.applyFile(resolve(MIGRATIONS, "20261227200000_0341_pub_tabs.sql"));
    expect(pg.sql(asServiceRole("select count(*) from public.pub_tabs"))).toBe("0");
  });
});
