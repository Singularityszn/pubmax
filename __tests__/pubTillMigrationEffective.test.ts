import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { hold } from "./helpers/crewAdmissionHarness";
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
  it("preserves the products of each surviving serving across counts, retries and line removal", () => {
    const operator = "a3500000-0000-4000-8000-000000000003";
    pg.sql(`insert into auth.users(id) values ('${operator}')`);
    const stock = (name: string) => pg.sql(`insert into public.pub_stock_lines(venue_id, written_by, name, supplier, pack, line_key, par_tenths)
      values ('bar', '${operator}', '${name}', 'Shop', '330 ml bottle', '${name}|330 ml bottle', 10) returning id`);
    const beer = stock("beer");
    const soda = stock("soda");
    const writers = `array['bar'], array['${operator}']::uuid[], '${operator}'`;
    const tab = pg.sql(asServiceRole(`select id from public.open_pub_tab('bar', ${writers}, 'Bar', 80, gen_random_uuid())`));
    const drink = (field: string, quantity: number) => ({ field, name: field, unitPence: 600, quantity });
    const part = (field: string, name: string) => ({ field, unitPence: 600, product: name + "|330 ml bottle", micro: 10000000 });
    const change = (revision: number, lines: object[], products: object[], attempt = "gen_random_uuid()") =>
      pg.sql(asServiceRole(`select public.record_till_round(${writers}, '${tab}', ${revision}, '${lines.length ? "open" : "closed"}',
        '${JSON.stringify(lines)}', ${attempt}, '${JSON.stringify(products)}')->>'outcome'`));
    const read = () => JSON.parse(pg.sql(asServiceRole(`select public.pub_till_pours(array['${tab}']::uuid[])`)));
    pg.sql(`insert into public.pub_drink_specs (venue_id,field,parts,written_by)
      values ('bar','Shandy','[{"productKey":"replacement|330 ml bottle","ml":45}]','${operator}')`);
    const first = [drink("Shandy", 2)];
    const parts = [part("Shandy", "beer"), part("Shandy", "soda"), part("Shandy", "missing"),
      { ...part("Shandy", "lime"), micro: 0, ml: 15 }];
    expect(change(0, first, parts, `'${operator}'`)).toBe("saved");
    expect(change(0, first, parts, `'${operator}'`)).toBe("repeated");
    for (const [id, product] of [[beer, "beer"], [soda, "soda"]]) {
      pg.sql(asServiceRole(`select public.count_pub_stock_line('bar', ${writers}, '${id}', '${product}|330 ml bottle', 90)`));
    }
    expect(change(1, [drink("Shandy", 1)], [])).toBe("saved");
    pg.sql(`delete from public.pub_drink_specs where venue_id='bar'`);
    expect(change(2, [...first, drink("Beer", 1)], [part("Beer", "beer")])).toBe("saved");
    expect(read()).toEqual([]);
    expect(change(3, [], [])).toBe("saved");
    const evidence = read();
    expect(evidence).toHaveLength(3);
    expect(evidence.find((round: { key: string }) => round.key.includes(":1-2:")).recipeMl)
      .toEqual({ "lime|330 ml bottle": 15 });
    expect(evidence.find((round: { key: string }) => round.key.includes(":1-2:")).expected)
      .toContain("missing|330 ml bottle");
    expect(evidence).toEqual(expect.arrayContaining([
      expect.objectContaining({ quantity: 1, key: expect.stringContaining(":1-2:"), products: { "beer|330 ml bottle": 10000000, "soda|330 ml bottle": 10000000 } }),
      expect.objectContaining({ quantity: 1, key: expect.stringContaining(":2-2:"), products: {} }),
      expect.objectContaining({ quantity: 1, key: expect.stringContaining(":1-1:"), products: { "beer|330 ml bottle": 10000000 } }),
    ]));
    pg.sql(`delete from public.pub_stock_lines where id='${soda}';
      update public.pub_stock_lines set line_key='ale|can' where id='${beer}'`);
    expect(read()).toEqual(evidence);
    pg.sql(`delete from auth.users where id='${operator}'`);
    expect(read()).toEqual([]);
  });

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
    const version = `select public.pub_till_cost_version(array['pub'], array['${owner}']::uuid[], '2025-04-03')`;
    const save = (writer = owner, key = "red|75 cl bottle", day = "2025-04-03") =>
      `select public.save_pub_till_day('pub', array['pub'], array['${owner}']::uuid[], '${writer}', '${day}',
       '{"day":"${day}","lines":[{"field":"Red","sold":3}]}', '[{"id":"${id}","product":"${key}","micro":10000000}]', '{}'::uuid[], (${version.replace("2025-04-03", day)}))`;
    const read = "select count(*) from public.pub_till_days";
    const pours = `select public.pub_till_pours(array['${other}']::uuid[])`;
    const diff = `select difference from public.pub_till_differences(array['${id}']::uuid[], '2025-01-01', '2099-01-01')`;
    for (const [role, sub] of [["anon", null], ["authenticated", owner]] as const) {
      for (const query of [read, save(), diff, pours, version,
        `select public.record_till_round(array['pub'],array['${owner}']::uuid[],'${owner}','${owner}',0,'open','[]','${other}','[]')`,
        "select public.pub_till_waste_unknown(array['pub'],'{}','2025-04-03')",
        "select public.pub_till_tabs_match(array['pub'],'2025-04-03','{}')", "select * from public.pub_till_saved_days", "select * from public.pub_till_waste_gaps"]) expect((await pg.attempt(asBrowserRole(role, sub, query))).ok).toBe(false);
    }
    expect(pg.sql(asServiceRole(save()))).toBe("changed");
    pg.sql(`with first_count as (
      insert into public.pub_stock_moves(line_id, written_by, kind, tenths, created_at)
        values ('${id}', '${owner}', 'count', 100, '2025-04-01') returning seq, tenths, created_at
      ) update public.pub_stock_lines set counted_seq = c.seq, count_tenths = c.tenths, counted_at = c.created_at
      from first_count c where id = '${id}'`);
    expect(pg.sql(asServiceRole(save(owner, "red|75 cl bottle", "2025-03-31")))).toBe("changed");
    expect(pg.sql(asServiceRole(save(other)))).toBe("changed");
    const staleAuthors = save().replace(`array['${owner}']`, `array['${owner}','${other}']`);
    expect(pg.sql(asServiceRole(staleAuthors))).toBe("changed");
    expect(pg.sql(asServiceRole(save(owner, "changed")))).toBe("changed");
    expect(pg.sql(read)).toBe("0");
    // The other operator closed a tab, then lost access. Its details are
    // hidden from the import, but its sales may still be in shared stock.
    const hidden = pg.sql(`insert into public.pub_tabs (venue_id,written_by,label,status,open_key,closed_at)
      values ('pub','${other}','Snug','closed',gen_random_uuid(),'2025-04-02 20:00Z') returning id`);
    const hiddenDay = save(owner, "red|75 cl bottle", "2025-04-02");
    expect(pg.sql(asServiceRole(hiddenDay))).toBe("changed");
    pg.sql(`delete from public.pub_tabs where id='${hidden}'`);
    expect(pg.sql(asServiceRole(hiddenDay))).toBe("changed");
    expect(pg.sql(asServiceRole(`select public.pub_till_waste_unknown(array['pub'],array['${owner}']::uuid[],'2025-04-03')`))).toBe("t");
    expect(pg.sql(asServiceRole(`select public.pub_till_waste_unknown(array['pub'],array['${owner}']::uuid[],current_date + 2)`))).toBe("f");
    // A pre-migration tab can be gone while its sale remains on shared stock.
    const orphan = pg.sql(`insert into public.pub_stock_moves(line_id,kind,tenths,key,created_at)
      values ('${id}','sale',-10,'tab:${hidden}:glass:1-1:attempt','2025-04-03 19:00Z') returning id`);
    expect(pg.sql(asServiceRole(save()))).toBe("changed");
    pg.sql(`delete from public.pub_stock_moves where id='${orphan}'`);
    const joining = await hold(`insert into public.venue_operators(account_id,venue_id,verification_state,evidence_kind)
      values ('${other}','pub','verified','phone')`, "postgres", "rollback", pg);
    try {
      expect(pg.sql(asServiceRole(save()))).toBe("changed");
    } finally {
      await joining.finish();
    }
    // A new operator can join between the last application read and the RPC.
    claim(other, "pub", "verified");
    expect(pg.sql(asServiceRole(save()))).toBe("changed");
    expect(pg.sql(read)).toBe("0");
    expect(pg.sql("select count(*) from public.pub_stock_moves where kind='sale'")).toBe("0");
    claim(other, "pub", "revoked");
    const open = pg.sql(`insert into public.pub_tabs(venue_id,written_by,label,open_key,opened_at)
      values ('pub','${other}','Bar',gen_random_uuid(),'2025-04-05 12:00Z') returning id`);
    const shared = pg.sql(`insert into public.pub_stock_moves(line_id,kind,tenths,key,created_at)
      values ('${id}','sale',-10,'tab:${open}:glass:1-1:attempt','2025-04-05 12:30Z') returning id`);
    pg.sql(`delete from public.pub_tabs where id='${open}'`);
    expect(pg.sql("select count(*) from public.pub_till_saved_days where venue_id='pub' and trading_day='2025-04-05'")).toBe("1");
    pg.sql(`delete from public.pub_stock_moves where id='${shared}'`);
    const before = pg.sql(asServiceRole(version));
    const edit = await hold(`insert into public.pub_cost_settings(venue_id,written_by,spirit_measure_ml)
      values ('pub','${owner}',35)`, "postgres", "commit", pg);
    try {
      expect(pg.sql(asServiceRole(save()))).toBe("changed");
    } finally {
      await edit.finish();
    }
    expect(pg.sql(asServiceRole(save().replace(`(${version})`, `'${before}'`)))).toBe("changed");
    expect(pg.sql(read)).toBe("0");
    const beforeWaste = pg.sql(asServiceRole(version));
    const waste = await hold(`insert into public.pub_stock_moves(line_id,written_by,kind,tenths,key,created_at)
      values ('${id}','${owner}','waste',-1,'waste-late','2025-04-04 03:59Z')`, "postgres", "commit", pg);
    try {
      expect(pg.sql(asServiceRole(save()))).toBe("changed");
    } finally {
      await waste.finish();
    }
    expect(pg.sql(asServiceRole(save().replace(`(${version})`, `'${beforeWaste}'`)))).toBe("changed");
    expect(pg.sql(read)).toBe("0");
    const results = await Promise.all([pg.attempt(asServiceRole(save())), pg.attempt(asServiceRole(save()))]);
    expect(results.every((result) => result.ok)).toBe(true);
    expect(pg.sql(asServiceRole(save()))).toBe("exists");
    expect(pg.sql(read)).toBe("1");
    expect(pg.sql("select trim_scale(sum(tenths)) from public.pub_stock_moves where kind = 'sale'")).toBe("-10");
    count(79);
    expect(pg.sql(asServiceRole(diff))).toBe("-10");
    // The other keeper imports a late sale already included in the count.
    claim(other, "pub", "verified");
    const late = save(other, "red|75 cl bottle", "2025-04-04")
      .replace(`array['${owner}']`, `array['${owner}','${other}']`)
      .replace('"micro":10000000', '"micro":10000000,"counted":true');
    expect(pg.sql(asServiceRole(late))).toBe("saved");
    expect(pg.sql(asServiceRole(diff))).toBe("0");
    expect(pg.sql(`select count_tenths from public.pub_stock_lines where id = '${id}'`)).toBe("79");
    const replacement = save(owner, "red|75 cl bottle", "2025-04-04");
    expect(pg.sql(asServiceRole(replacement))).toBe("changed");
    expect(pg.sql(read)).toBe("2");
    const removed = pg.sql(`insert into public.pub_stock_lines(venue_id, written_by, name, supplier, pack, line_key, par_tenths)
      values ('pub', '${owner}', 'Soda', 'Shop', 'can', 'soda|can', 10) returning id`);
    for (const [hour, action, qty] of [[3, "update public.pub_stock_lines set line_key = 'soda|bottle'", 1], [5, "delete from public.pub_stock_lines", 2]] as const) {
      pg.sql(`insert into public.pub_stock_moves(line_id, written_by, kind, tenths, key, created_at)
        values ('${removed}', '${owner}', 'waste', -10, 'waste-test', '2025-05-02 0${hour}:00:00+00');
        ${action} where id='${removed}'`);
      expect(pg.sql(`select count(*) from public.pub_till_waste_gaps where venue_id='pub'`)).toBe(String(qty));
    }
    const empty = (writer: string) => `select public.save_pub_till_day('second', array['second'], array['${writer}']::uuid[], '${writer}',
      '2025-04-04', '{"day":"2025-04-04","lines":[{"field":"Red","sold":3}]}', '[]', '{}'::uuid[], public.pub_till_cost_version(array['second'], array['${writer}']::uuid[], '2025-04-04'))`;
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
    expect(pg.sql(asServiceRole(diff))).toBe("0");
    expect(pg.sql(asServiceRole(replacement))).toBe("changed");
    expect(pg.sql(read)).toBe("1");
    expect(pg.sql(`select count(*) from public.pub_till_days where venue_id='second'`)).toBe("0");
    expect(pg.sql(asServiceRole(empty(owner)))).toBe("changed");
    pg.sql(`\\i ${resolve("supabase/migrations/rollback", name + "_rollback.sql")}`);
    expect(pg.sql("select count(*) from public.pub_stock_moves where kind = 'sale'")).toBe("0");
    expect(pg.sql("select count(*) from public.pub_stock_moves where kind = 'count'")).toBe("2");
    expect(pg.sql("select to_regprocedure('public.pub_till_pours(uuid[])') is null")).toBe("t");
    expect(pg.sql("select count(*) from information_schema.columns where table_name='pub_tabs' and column_name='till_rounds'")).toBe("0");
    for (const table of ["pub_till_days", "pub_till_saved_days", "pub_till_waste_gaps"]) {
      expect(pg.sql(`select to_regclass('public.${table}') is null`)).toBe("t");
    }
  });
});
