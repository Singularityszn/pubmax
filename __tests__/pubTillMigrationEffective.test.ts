import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { asBrowserRole, asServiceRole, postgresSkipReason, startMigratedPostgres, type PostgresSession } from "./helpers/postgres";

const owner = "a3500000-0000-4000-8000-000000000001";
const other = "a3500000-0000-4000-8000-000000000002";
const name = "20261229102000_0350_pub_till_days";
let pg: PostgresSession;

beforeAll(async () => {
  if (postgresSkipReason()) return;
  pg = await startMigratedPostgres({ label: "pub-till-0350", database: "pubmax_till_0350" });
}, 300_000);
afterAll(async () => { await pg?.stop(); });

describe.skipIf(postgresSkipReason())("a final till export (0350)", () => {
  it("deducts once, rejects stale lines and invisible writers, and rolls back with no orphan pour", async () => {
    pg.sql(`insert into auth.users(id) values ('${owner}'), ('${other}')`);
    const claim = (account: string, venue: string, status: string) => pg.sql(`
      insert into public.venue_operators(account_id,venue_id,verification_state,evidence_kind)
      values ('${account}','${venue}','${status}','phone')
      on conflict (account_id,venue_id) do update set verification_state=excluded.verification_state`);
    claim(owner, "pub", "verified");
    const id = pg.sql(`insert into public.pub_stock_lines(venue_id, written_by, name, supplier, pack, line_key, par_tenths)
      values ('pub', '${owner}', 'Red', 'Shop', '75 cl bottle', 'red|75 cl bottle', 10) returning id`);
    const count = (qty: number) => pg.sql(asServiceRole(`select public.count_pub_stock_line('pub', array['pub'], array['${owner}']::uuid[],
      '${owner}', '${id}', 'red|75 cl bottle', ${qty})`));
    const save = (writer = owner, key = "red|75 cl bottle", day = "2025-04-03") =>
      `select public.save_pub_till_day('pub', array['pub'], array['${owner}']::uuid[], '${writer}', '${day}',
       '{"day":"${day}","lines":[{"field":"Red","sold":3}]}', '[{"id":"${id}","product":"${key}","micro":10000000}]', '{}'::uuid[])`;
    const read = "select count(*) from public.pub_till_days";
    const pours = `select public.pub_till_pours(array['${id}']::uuid[], array['${other}']::uuid[])`;
    const diff = `select difference from public.pub_till_differences(array['${id}']::uuid[], '2025-01-01', '2099-01-01')`;
    for (const [role, sub] of [["anon", null], ["authenticated", owner]] as const) {
      for (const query of [read, save(), diff, pours, "select * from public.pub_till_saved_days", "select * from public.pub_till_waste_gaps"]) expect((await pg.attempt(asBrowserRole(role, sub, query))).ok).toBe(false);
    }
    expect(pg.sql(asServiceRole(save()))).toBe("changed");
    pg.sql(`with first_count as (
      insert into public.pub_stock_moves(line_id, written_by, kind, tenths, created_at)
        values ('${id}', '${owner}', 'count', 100, '2025-04-01') returning seq, tenths, created_at
      ) update public.pub_stock_lines set counted_seq = c.seq, count_tenths = c.tenths, counted_at = c.created_at
      from first_count c where id = '${id}'`);
    expect(pg.sql(asServiceRole(save(owner, "red|75 cl bottle", "2025-03-31")))).toBe("changed");
    expect(pg.sql(asServiceRole(save(other)))).toBe("changed");
    expect(pg.sql(asServiceRole(save(owner, "changed")))).toBe("changed");
    expect(pg.sql(read)).toBe("0");
    const results = await Promise.all([pg.attempt(asServiceRole(save())), pg.attempt(asServiceRole(save()))]);
    expect(results.every((result) => result.ok)).toBe(true);
    expect(pg.sql(asServiceRole(save()))).toBe("exists");
    expect(pg.sql(read)).toBe("1");
    expect(pg.sql("select trim_scale(sum(tenths)) from public.pub_stock_moves where kind = 'sale'")).toBe("-10");
    count(85);
    expect(pg.sql(asServiceRole(diff))).toBe("-5");
    // The late report accounts for the five tenths, leaving the physical balance alone.
    const late = save(owner, "red|75 cl bottle", "2025-04-04").replace('"micro":10000000', '"micro":5000000,"counted":true');
    expect(pg.sql(asServiceRole(late))).toBe("saved");
    expect(pg.sql(asServiceRole(diff))).toBe("0");
    expect(pg.sql(`select count_tenths from public.pub_stock_lines where id = '${id}'`)).toBe("85");
    const replacement = late.replaceAll(owner, other).replace(/'\[\{.*?\}\]'/, "'[]'");
    expect(pg.sql(asServiceRole(replacement))).toBe("changed");
    expect(pg.sql(read)).toBe("2");
    // Signed pours from the closed tab only, in reverse booking order.
    pg.sql(`insert into public.pub_stock_moves(line_id, written_by, kind, tenths, key) values
      ('${id}', '${owner}', 'sale', -20, 'tab:${other}:red:1-2:${owner}'),
      ('${id}', '${owner}', 'sale', 10, 'tab:${other}:red:1:${other}')`);
    expect(JSON.parse(pg.sql(asServiceRole(pours)))).toMatchObject([{ id, micro: 10000000 }, { id, micro: -20000000 }]);
    pg.sql(`delete from public.pub_stock_moves where key like 'tab:%'`);
    const removed = pg.sql(`insert into public.pub_stock_lines(venue_id, written_by, name, supplier, pack, line_key, par_tenths)
      values ('pub', '${owner}', 'Soda', 'Shop', 'can', 'soda|can', 10) returning id`);
    for (const [hour, action, qty] of [[3, "update public.pub_stock_lines set line_key = 'soda|bottle'", 1], [5, "delete from public.pub_stock_lines", 2]] as const) {
      pg.sql(`insert into public.pub_stock_moves(line_id, written_by, kind, tenths, key, created_at)
        values ('${removed}', '${owner}', 'waste', -10, 'waste-test', '2025-05-02 0${hour}:00:00+00');
        ${action} where id='${removed}'`);
      expect(pg.sql(asServiceRole(`select count(*) from public.pub_till_waste_gaps where venue_id='pub' and written_by='${owner}'`))).toBe(String(qty));
    }
    const empty = (writer: string) => `select public.save_pub_till_day('second', array['second'], array['${writer}']::uuid[], '${writer}',
      '2025-04-04', '{"day":"2025-04-04","lines":[{"field":"Red","sold":3}]}', '[]', '{}'::uuid[])`;
    expect(pg.sql(asServiceRole(empty(other)))).toBe("changed");
    claim(other, "old", "verified");
    const underAlias = empty(other).replace("array['second']", "array['second','old']");
    claim(other, "second", "verified");
    claim(other, "second", "revoked");
    expect(pg.sql(asServiceRole(underAlias))).toBe("changed");
    expect(pg.sql(asServiceRole(underAlias.replace("'second','old'", "'old','second'")))).toBe("changed");
    expect(pg.sql("select count(*) from public.pub_till_saved_days where venue_id='second'")).toBe("0");
    pg.sql(`delete from public.venue_operators where venue_id='second' and account_id='${other}'`);
    expect(pg.sql(asServiceRole(underAlias))).toBe("saved");
    claim(owner, "second", "verified");
    pg.sql(`delete from auth.users where id = '${other}'`);
    expect(pg.sql(`select count(*) from public.pub_till_days where venue_id='second'`)).toBe("0");
    expect(pg.sql(asServiceRole(empty(owner)))).toBe("changed");
    pg.sql(`\\i ${resolve("supabase/migrations/rollback", name + "_rollback.sql")}`);
    expect(pg.sql("select count(*) from public.pub_stock_moves where kind = 'sale'")).toBe("0");
    expect(pg.sql("select count(*) from public.pub_stock_moves where kind = 'count'")).toBe("2");
    for (const table of ["pub_till_days", "pub_till_saved_days", "pub_till_waste_gaps"]) {
      expect(pg.sql(`select to_regclass('public.${table}') is null`)).toBe("t");
    }
  });
});
