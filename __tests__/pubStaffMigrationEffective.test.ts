import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { hold } from "./helpers/crewAdmissionHarness";
import { postgresPoll } from "./helpers/postgresPoll";
import { asBrowserRole, asServiceRole, postgresSkipReason, startMigratedPostgres, type PostgresSession } from "./helpers/postgres";

const owner = randomUUID();
const staff = randomUUID();
const claim = randomUUID();
const stock = randomUUID();
const key = randomUUID();
let pg: PostgresSession;

beforeAll(async () => {
  if (postgresSkipReason()) return;
  pg = await startMigratedPostgres({ label: "pub-staff-0348", database: "pubmax_pub_staff_0348" });
  pg.sql(`insert into auth.users (id) values ('${owner}'), ('${staff}');
    insert into public.venue_operators (id, account_id, venue_id, verification_state, evidence_kind)
      values ('${claim}', '${owner}', 'pub', 'verified', 'phone');
    insert into public.pub_stock_lines(id,venue_id,written_by,name,supplier,pack,line_key,par_tenths)
      values ('${stock}','pub','${owner}','Ale','Brewery','keg','ale|keg',10)`);
});
afterAll(async () => { await pg?.stop(); });

describe.skipIf(postgresSkipReason())("pub staff permissions (0348)", () => {
  const issue = (role: string) => {
    expect(pg.sql(asServiceRole(`select public.manage_pub_staff(array['pub'], '${owner}', 'invite', '${claim}', '${staff}', '${role}')`))).toBe("t");
    return pg.sql("select id from public.pub_staff where venue_id='pub'");
  };
  const accept = (id: string, ids = "'pub'") =>
    pg.sql(asServiceRole(`select public.manage_pub_staff(array[${ids}], '${staff}', 'accept', '${id}')`));
  const call = (id: string, action: string, input: object, venue = "pub") =>
    `select public.work_pub_shift('${id}', '${staff}', array['${venue}'], array['${owner}']::uuid[], '${action}', '${JSON.stringify(input)}')`;
  const open = { p_key: key, p_label: "Snug", p_max: 80 };
  const count = { p_line_id: stock, p_line_key: "ale|keg", p_tenths: 20, p_seen: 0, p_key: "count:abcdefgh" };
  const denied = (statement: string) => expect(pg.expectRefusal(asServiceRole(statement))).toMatch(/No current shift|Not on this shift/);

  it("checks the exact live grant at write time and records the member who counted", () => {
    const bar = issue("bartender");
    denied(call(bar, "open", open));
    expect(accept(bar)).toBe("t");
    for (const [role, sub] of [["anon", null], ["authenticated", staff]] as const) {
      for (const statement of ["select * from public.pub_staff", "delete from public.pub_staff", call(bar, "open", open)]) {
        expect(pg.expectRefusal(asBrowserRole(role, sub, statement))).toMatch(/permission denied/i);
      }
    }
    denied(call(bar, "count", count));
    denied(call(bar, "open", open, "another"));
    const tab = JSON.parse(pg.sql(asServiceRole(call(bar, "open", open))));
    expect(tab.written_by).toBe(owner);
    const change = { p_id: tab.id, p_revision: 0, p_status: "open", p_key: randomUUID(),
      p_lines: [{ field: "Ale", name: "Ale", quantity: 1, unitPence: 530 }], p_pours: [{ product: "ale|keg", field: "Ale", unitPence: 530, micro: 1000000 }] };
    expect(JSON.parse(pg.sql(asServiceRole(call(bar, "change", change)))).outcome).toBe("saved");
    expect(pg.sql("select written_by from public.pub_stock_moves where kind='sale'")).toBe(staff);
    expect(pg.expectRefusal(asServiceRole(`delete from public.pub_staff where id='${bar}'`))).toMatch(/permission denied/i);
    expect(pg.sql(asServiceRole(`select public.manage_pub_staff(array['pub'], '${staff}', 'remove', '${bar}')`))).toBe("f");
    expect(pg.sql(asServiceRole(`select public.manage_pub_staff(array['pub'], '${owner}', 'remove', '${bar}')`))).toBe("t");
    const manager = issue("manager");
    expect(accept(manager)).toBe("t");
    denied(call(bar, "change", change));
    // An operator can record a move in the same transaction as a shift count.
    pg.sql(asServiceRole(`begin;
      ${call(manager, "count", count)};
      select public.append_pub_stock_moves('pub', array['pub'], array['${owner}']::uuid[], '${owner}',
        '[{"line_key":"ale|keg","kind":"waste","tenths":-1,"key":"waste:abcdefgh"}]');
      commit;`));
    expect(pg.sql("select written_by from public.pub_stock_moves where kind='count'")).toBe(staff);
    expect(pg.sql("select written_by from public.pub_stock_moves where kind='waste'")).toBe(owner);
    pg.sql(`update public.venue_operators set verification_state='revoked' where id='${claim}'`);
    denied(call(manager, "count", count));
    expect(pg.sql("select count(*) from public.pub_staff")).toBe("0");
    expect(pg.sql("select count(*) from public.pub_tabs")).toBe("1");
  });

  it("rejects an alias grant when the canonical claim changes after the writer list was read", async () => {
    const keeper = randomUUID();
    const alias = randomUUID();
    pg.sql(`insert into auth.users (id) values ('${keeper}');
      insert into public.venue_operators (id, account_id, venue_id, verification_state, evidence_kind)
        values ('${alias}', '${keeper}', 'old', 'verified', 'phone')`);
    const ids = "'current','old'";
    expect(pg.sql(asServiceRole(`select public.manage_pub_staff(array[${ids}], '${keeper}', 'invite', '${alias}', '${staff}', 'manager')`))).toBe("t");
    const id = pg.sql("select id from public.pub_staff where venue_id='current'");
    expect(accept(id, ids)).toBe("t");
    const check = await hold(`select public.manage_pub_staff(array[${ids}], '${keeper}', 'remove', '${randomUUID()}')`, "service_role", "commit", pg);
    const inserted = pg.sqlAsync(`set application_name='staff_claim_replacement';
      insert into public.venue_operators (id, account_id, venue_id, verification_state, evidence_kind)
        values ('${randomUUID()}', '${keeper}', 'current', 'pending', 'phone')`);
    void inserted.catch(() => {});
    try {
      await postgresPoll(() => pg.sqlAsync(`select exists(select 1 from pg_stat_activity
        where application_name='staff_claim_replacement' and wait_event_type='Lock' and cardinality(pg_blocking_pids(pid))>0)`)).toBe("t");
    } finally {
      await check.finish();
    }
    await inserted;
    expect(accept(id, ids)).toBe("f");
    expect(pg.sql(asServiceRole(`select public.manage_pub_staff(array[${ids}], '${keeper}', 'remove', '${id}')`))).toBe("f");
    expect(pg.sql(`select count(*) from public.pub_staff where id='${id}'`)).toBe("0");
    denied(`select public.work_pub_shift('${id}', '${staff}', array['current','old'], array['${keeper}']::uuid[], 'open', '${JSON.stringify(open)}')`);
    expect(pg.sql("select count(*) from public.pub_tabs where venue_id='current'")).toBe("0");
    const next = pg.sql("update public.venue_operators set verification_state='verified' where venue_id='current' returning id");
    expect(pg.sql(asServiceRole(`select public.manage_pub_staff(array[${ids}], '${keeper}', 'invite', '${next}', '${staff}', 'manager')`))).toBe("t");
    expect(pg.sql("select accepted from public.pub_staff where venue_id='current'")).toBe("f");
    pg.sql("delete from public.pub_staff where venue_id='current'");
  });

  it("withdraws even a pending invitation when the verified account is deleted", () => {
    const keeper = randomUUID();
    const another = randomUUID();
    pg.sql(`insert into auth.users (id) values ('${keeper}');
      insert into public.venue_operators (id, account_id, venue_id, verification_state, evidence_kind)
        values ('${another}', '${keeper}', 'next', 'verified', 'phone');
      insert into public.pub_staff(claim_id,venue_id,account_id,role) values ('${another}','next','${staff}','manager')`);
    expect(pg.sql("select keeper_id from public.pub_staff where venue_id='next'")).toBe(keeper);
    pg.sql(`delete from auth.users where id = '${keeper}'`);
    expect(pg.sql("select count(*) from public.pub_staff where venue_id='next'")).toBe("0");
  });

  it("removes grants without removing a pub's records and can be applied again", () => {
    const dir = resolve(process.cwd(), "supabase/migrations");
    pg.applyFile(resolve(dir, "rollback/20261229100000_0348_pub_staff_rollback.sql"));
    expect(pg.sql("select to_regclass('public.pub_staff') is null")).toBe("t");
    pg.applyFile(resolve(dir, "20261229100000_0348_pub_staff.sql"));
    expect(pg.sql("select count(*) from public.pub_staff")).toBe("0");
  });
});
