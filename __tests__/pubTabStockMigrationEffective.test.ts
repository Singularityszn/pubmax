// Migration 0347 on real PostgreSQL: a drink leaves the pub's stock when it
// goes on a tab, in one transaction with the tab change. A count between the
// pour and the close stands. An attempt sent twice books once, whatever the
// recipes say the second time. A drink that comes off puts back what its own
// round booked, on the stock line it was booked on. A close books nothing and
// waits for no stock line. A tab change is saved when its stock cannot be
// booked. The rollbacks leave nothing behind in either order.

import { createHash } from "node:crypto";
import { resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { TabLine } from "@/lib/pubTabs";
import { tabLineChanges, tabPours, tabPutBack, tabSaleKey, type PubRecipes, type TabPour } from "@/lib/tabSales";

import { hold } from "./helpers/crewAdmissionHarness";
import { asBrowserRole, asServiceRole, postgresSkipReason, startMigratedPostgres, type PostgresSession } from "./helpers/postgres";

vi.mock("server-only", () => ({}));

const USER = "a3470000-0000-4000-8000-000000000001";
const STAFF = "a3470000-0000-4000-8000-000000000002";
const LATER = "a3470000-0000-4000-8000-000000000003";
const PUB = "venue-crown";
const MIGRATIONS = resolve(process.cwd(), "supabase/migrations");
const CHANGE = "public.change_pub_tab_stock(text[],uuid[],uuid,uuid,integer,text,jsonb,uuid,jsonb)";
const APPEND = "public.append_pub_stock_moves(text,text[],uuid[],uuid,jsonb)";
/** One pint is 1/88 of an 11 gallon keg: 0.113636 tenths, with no draught loss. */
const PINT = 0.113636;
/** A figure as the record holds it: six decimals of a tenth. */
const tenths = (value: number) => Number(value.toFixed(6));
const RECIPES: PubRecipes = {
  links: [{ field: "Stout, pint", productKey: "stout|11 gal keg" }, { field: "Mild, pint", productKey: "mild|11 gal keg" }],
  specs: [{ field: "Black and tan", parts: [{ productKey: "stout|11 gal keg", ml: 284 }, { productKey: "mild|11 gal keg", ml: 284 }] }],
  spiritMeasureMl: 25,
};
const drink = (field: string, quantity: number, unitPence = 620): TabLine => ({ field, name: field.split(",")[0]!, quantity, unitPence });
const stout = (quantity: number, unitPence = 620) => [drink("Stout, pint", quantity, unitPence)];

let pg: PostgresSession;
const writers = (accounts: string[]) => `array['${accounts.join("','")}']::uuid[]`;
let made = 0;
const key = () => `a3470000-0000-4000-9000-${String(made += 1).padStart(12, "0")}`;
/** A stock line the pub keeps, by its id. */
const keep = (name: string, pack = "11 gal keg", by = USER) => pg.sql(`insert into public.pub_stock_lines
  (venue_id, written_by, name, supplier, pack, line_key, par_tenths) values ('${PUB}', '${by}', '${name}', 'Fennel & Hart', '${pack}', lower('${name}') || '|${pack}', 20) returning id`);
const count = (line: string, tenths: number) => pg.sql(asServiceRole(`select public.count_pub_stock_line('${PUB}', array['${PUB}'], ${writers([USER, STAFF])}, '${STAFF}',
  '${line}', (select line_key from public.pub_stock_lines where id = '${line}'), ${tenths})`));
/** What the pub reads for a line: its last count and its moves since. */
const onHand = (line: string) => Number(pg.sql(asServiceRole(
  `select h.count_tenths + h.moved from public.pub_stock_moved(array['${PUB}'], ${writers([USER, STAFF])}) h where h.line_id = '${line}'`)));
/** A line's moves that a tab booked, oldest first: "<kind>:<tenths>". */
const booked = (line: string) => pg.sql(`select coalesce(string_agg(kind || ':' || trim_scale(tenths), ',' order by seq), '') from public.pub_stock_moves
  where line_id = '${line}' and key like 'tab:%'`);
/** The moves one tab booked on any line, oldest first: "<kind>:<tenths>". */
const bookedBy = (tab: string) => pg.sql(`select coalesce(string_agg(kind || ':' || trim_scale(tenths), ',' order by seq), '') from public.pub_stock_moves where key like 'tab:${tab}:%'`);
const open = (label: string) => pg.sql(asServiceRole(
  `select id from public.open_pub_tab('${PUB}', array['${PUB}'], ${writers([USER, STAFF])}, '${USER}', '${label}', 80, gen_random_uuid())`));
/** "<outcome>:<revision>", or "" when the pub holds no such tab or the caller does not run it. */
const call = (id: string, revision: number, status: string, lines: readonly TabLine[], pours: readonly TabPour[] = [], attempt = key(), by = STAFF, runs = [USER, STAFF]) =>
  `select (c->>'outcome') || ':' || (c->'tab'->>'revision') from public.change_pub_tab_stock(array['${PUB}'], ${writers(runs)}, '${by}', '${id}', ${revision}, '${status}',
    '${JSON.stringify(lines)}'::jsonb, '${attempt}', '${JSON.stringify(pours)}'::jsonb) c`;
const change = (...sent: Parameters<typeof call>) => asServiceRole(call(...sent));

/**
 * A tab as one phone holds it. `put` sends the lines the tab should hold, with what the added drinks pour by the
 * recipes of that moment, as the server works them out.
 */
function tabOf(label: string) {
  const id = open(label);
  let revision = 0;
  let lines: readonly TabLine[] = [];
  const pours = (next: readonly TabLine[], recipes: PubRecipes) => tabPours(tabLineChanges(lines, next), recipes);
  const took = (said: string, next: readonly TabLine[], status: string) => {
    if (said.startsWith("saved")) {
      revision += 1;
      if (status === "open") lines = next;
    }
    return said;
  };
  return {
    id,
    statement: (next: readonly TabLine[], attempt = key(), recipes = RECIPES) => change(id, revision, "open", next, pours(next, recipes), attempt),
    put: (next: readonly TabLine[], recipes = RECIPES, attempt = key()) => took(pg.sql(change(id, revision, "open", next, pours(next, recipes), attempt)), next, "open"),
    end: (status: "closed" | "void", attempt = key()) => took(pg.sql(change(id, revision, status, [], [], attempt)), [], status),
    took,
  };
}

beforeAll(async () => {
  if (postgresSkipReason()) return;
  pg = await startMigratedPostgres({ label: "pub-tab-stock-0347", database: "pubmax_pub_tab_stock_0347" });
  pg.sql(`insert into auth.users (id) values ('${USER}'), ('${STAFF}'), ('${LATER}')`);
}, 300_000);
afterAll(async () => { await pg?.stop(); });

describe.skipIf(postgresSkipReason())("the stock of a pub's tabs (0347)", () => {
  it("takes a drink out of stock when it goes on the tab, so a count before the close stands and the close books nothing", () => {
    const keg = keep("Stout");
    count(keg, 100);
    const tab = tabOf("Table 4");
    const round = key();
    expect(tab.put(stout(20), RECIPES, round)).toBe("saved:1");
    expect(onHand(keg)).toBe(tenths(100 - 20 * PINT));
    // The move names the member of staff who made the change, the tab line by its drink and price, and the drinks of that line it covers.
    expect(pg.sql(`select kind || '|' || written_by || '|' || key from public.pub_stock_moves where line_id = '${keg}' and kind <> 'count'`))
      .toBe(`sale|${STAFF}|${tabSaleKey(tab.id, createHash("md5").update("Stout, pint\u001f620").digest("hex").slice(0, 16), 1, 20, round)}`);
    // The cellar is counted while the tab is open. The pour is already in the count.
    count(keg, 98);
    expect(tab.end("closed")).toBe("saved:2");
    expect(onHand(keg)).toBe(98);
    expect(booked(keg)).toBe("sale:-2.27272");
  });

  it("books an attempt that is sent twice once, also when the drink is linked to another product by then, and gives the sale to one stock line", async () => {
    const keg = pg.sql("select id from public.pub_stock_lines where name = 'Stout'");
    const mild = keep("Mild");
    // A second member of staff keeps a line of the same keg. A sale goes to the line the pub counted last, and to no other.
    const second = keep("Stout", "11 gal keg", STAFF);
    count(keg, 100);
    count(mild, 100);
    const tab = tabOf("Bar");
    const round = key();
    expect(tab.put(stout(2), RECIPES, round)).toBe("saved:1");
    // The reply is lost. Before the phone sends the round again, the pub links the pint to another keg.
    const moved: PubRecipes = { ...RECIPES, links: [{ field: "Stout, pint", productKey: "mild|11 gal keg" }] };
    for (const revision of [0, 1]) expect(pg.sql(change(tab.id, revision, "open", stout(2), tabPours(tabLineChanges([], stout(2)), moved), round))).toBe("repeated:1");
    expect([onHand(keg), onHand(mild), booked(second)]).toEqual([tenths(100 - 2 * PINT), 100, ""]);
    // The same attempt from two connections at once is one change and one sale.
    const twice = key();
    const answers = await pg.concurrentResults([1, 2].map(() => tab.statement(stout(5), twice)));
    expect(answers.sort()).toEqual(["repeated:2", "saved:2"]);
    expect(onHand(keg)).toBe(tenths(100 - 5 * PINT));
    // Two phones send a round on the same revision: one is kept, and only its drinks leave the stock.
    const racing = await pg.concurrentResults([stout(6), stout(9)].map((next) => change(tab.id, 2, "open", next, tabPours(tabLineChanges(stout(5), next), RECIPES))));
    expect(racing.sort()).toEqual(["conflict:3", "saved:3"]);
    const held = Number(pg.sql(`select lines->0->>'quantity' from public.pub_tabs where id = '${tab.id}'`));
    expect(onHand(keg)).toBe(tenths(100 - held * PINT));
    pg.sql(`delete from public.pub_stock_lines where id = '${second}'`);
  });

  it("puts back what a tab line booked when drinks come off, on the stock line it was booked on", () => {
    const [keg, mild] = ["Stout", "Mild"].map((name) => pg.sql(`select id from public.pub_stock_lines where name = '${name}'`));
    count(keg!, 100);
    count(mild!, 100);
    const tab = tabOf("Garden");
    tab.put([...stout(6), drink("Black and tan", 2, 700)]);
    expect(onHand(keg!)).toBe(tenths(100 - 6 * PINT - 2 * 0.056818));
    expect(onHand(mild!)).toBe(tenths(100 - 2 * 0.056818));
    // Two of six pints come off: a third of what the line took goes back.
    tab.put([...stout(4), drink("Black and tan", 2, 700)]);
    expect(onHand(keg!)).toBe(tenths(100 - 4 * PINT - 2 * 0.056818));
    // The pub links its pint to the other keg. Two more pints pour from that keg. The four from before stay where they were booked.
    const moved: PubRecipes = { ...RECIPES, links: [{ field: "Stout, pint", productKey: "mild|11 gal keg" }] };
    tab.put([...stout(6), drink("Black and tan", 2, 700)], moved);
    expect([onHand(keg!), onHand(mild!)]).toEqual([tenths(100 - 4 * PINT - 2 * 0.056818), tenths(100 - 2 * PINT - 2 * 0.056818)]);
    // The line leaves the tab. Each keg gets back what this line took from it, whatever the recipe says now.
    tab.put([drink("Black and tan", 2, 700)], moved);
    expect([onHand(keg!), onHand(mild!)]).toEqual([tenths(100 - 2 * 0.056818), tenths(100 - 2 * 0.056818)]);
    // A void puts back every line.
    expect(tab.end("void")).toBe("saved:5");
    expect([onHand(keg!), onHand(mild!)]).toEqual([100, 100]);
    expect(pg.sql(`select count(*) filter (where kind = 'sale' and tenths < 0) || ':' || count(*) filter (where kind = 'sale' and tenths > 0) || ':' || sum(tenths)
      from public.pub_stock_moves where key like 'tab:${tab.id}:%'`)).toBe("4:5:0.000000");
  });

  it("puts back only what was poured since the stock line's last count, and nothing for a stock line that is gone or is another product now", () => {
    const [keg, mild] = ["Stout", "Mild"].map((name) => pg.sql(`select id from public.pub_stock_lines where name = '${name}'`));
    const tab = tabOf("Snug");
    tab.put(stout(10));
    // The count holds the ten pints. Five more go on, and then the whole line comes off: only the five go back.
    count(keg!, 50);
    tab.put(stout(15));
    expect(onHand(keg!)).toBe(tenths(50 - 5 * PINT));
    tab.put([]);
    expect(onHand(keg!)).toBe(50);
    // The pub removes a stock line while a tab holds drinks from it. The tab still changes, and the other keg gets its own back.
    tab.put([drink("Black and tan", 4, 700)]);
    pg.sql(`delete from public.pub_stock_lines where id = '${mild}'`);
    expect(tab.put([drink("Black and tan", 1, 700)])).toBe("saved:5");
    expect(onHand(keg!)).toBe(tenths(50 - 0.056818));
    expect(tab.end("void")).toBe("saved:6");
    expect(onHand(keg!)).toBe(50);
    // The pub makes a stock line another product while a tab holds pints from it. The record of the old product goes
    // with that edit (0344). A pint the server read for the old product books nothing on the new one, the pints that
    // come off put nothing back on it, and the tab changes every time.
    const ruby = keep("Ruby");
    count(ruby, 40);
    const pours: PubRecipes = { ...RECIPES, links: [{ field: "Ruby, pint", productKey: "ruby|11 gal keg" }] };
    const nook = tabOf("Nook");
    nook.put([drink("Ruby, pint", 4)], pours);
    expect(onHand(ruby)).toBe(tenths(40 - 4 * PINT));
    expect(pg.sql(asServiceRole(`select public.edit_pub_stock_line('${ruby}', array['${PUB}'], ${writers([USER, STAFF])}, '${
      JSON.stringify({ name: "Lager", pack: "11 gal keg", supplier: "Fennel & Hart", line_key: "lager|11 gal keg", par_tenths: 20, tied: false })}'::jsonb)`))).toBe("saved");
    expect(nook.put([drink("Ruby, pint", 6)], pours)).toBe("saved:2");
    expect(nook.put([drink("Ruby, pint", 1)], pours)).toBe("saved:3");
    count(ruby, 30);
    expect(nook.end("void")).toBe("saved:4");
    expect([onHand(ruby), pg.sql(`select count(*) from public.pub_stock_moves where key like 'tab:${nook.id}:%'`)]).toEqual([30, "0"]);
    // A drink with no stock line books nothing, and the tab takes it.
    const other = tabOf("Yard");
    expect(other.put([drink("Mild, pint", 3)])).toBe("saved:1");
    expect(other.end("closed")).toBe("saved:2");
    expect(pg.sql(`select count(*) from public.pub_stock_moves where key like 'tab:${other.id}:%'`)).toBe("0");
  });

  it("gives back what a drink's own round booked, newest round first, and nothing for a round that booked nothing", () => {
    const amber = keep("Amber");
    const pours: PubRecipes = { ...RECIPES, links: [{ field: "Amber, pint", productKey: "amber|11 gal keg" }] };
    const amberPints = (quantity: number) => [drink("Amber, pint", quantity)];
    const tab = tabOf("Window");
    /** What the app's own rule gives back for the tab line, from the moves the record holds for it since the count. */
    const byTheApp = (now: number) => tabPutBack((JSON.parse(pg.sql(`select coalesce(json_agg(json_build_object('seq', m.seq, 'micro', (m.tenths * 1000000)::bigint, 'key', m.key) order by m.seq), '[]')
      from public.pub_stock_moves m join public.pub_stock_lines s on s.id = m.line_id
      where m.line_id = '${amber}' and m.key like 'tab:${tab.id}:%' and m.seq > coalesce(s.counted_seq, 0)`)) as { seq: number; micro: number; key: string }[]), now) / 1_000_000;
    // Ten pints go on, and the cellar is counted. One pint is added by mistake and taken straight off: that pint goes back, and not a share of eleven.
    tab.put(amberPints(10), pours);
    count(amber, 60);
    tab.put(amberPints(11), pours);
    expect(byTheApp(10)).toBe(PINT);
    tab.put(amberPints(10), pours);
    expect(onHand(amber)).toBe(60);
    // The next pint to come off is one the count already holds. Nothing goes back.
    tab.put(amberPints(9), pours);
    expect(onHand(amber)).toBe(60);
    // Three rounds go on: 2, then 3 that book nothing because the recipes could not be read, then 4.
    tab.put(amberPints(11), pours);
    tab.put(amberPints(14), { ...pours, links: [] });
    tab.put(amberPints(18), pours);
    expect(onHand(amber)).toBe(tenths(60 - 6 * PINT));
    // Five come off: the 4 of the newest round go back, and the fifth is of the round that booked nothing.
    expect(byTheApp(13)).toBe(tenths(4 * PINT));
    tab.put(amberPints(13), pours);
    expect(onHand(amber)).toBe(tenths(60 - 2 * PINT));
    // Two more of that round come off, and nothing goes back. Then one of the first round: one pint.
    tab.put(amberPints(11), pours);
    expect(onHand(amber)).toBe(tenths(60 - 2 * PINT));
    tab.put(amberPints(10), pours);
    expect(onHand(amber)).toBe(tenths(60 - PINT));
    // A round goes on again in the places that came off, and the line leaves: every pint that is still out goes back, and no more.
    tab.put(amberPints(12), pours);
    expect(byTheApp(0)).toBe(tenths(3 * PINT));
    tab.put([], pours);
    expect(onHand(amber)).toBe(60);
    expect(pg.sql(`select sum(tenths) from public.pub_stock_moves where line_id = '${amber}' and seq > (select counted_seq from public.pub_stock_lines where id = '${amber}')`)).toBe("0.000000");
    // Drinks that went on before the pub kept the stock line give nothing back. One that goes on after it does.
    const early = tabOf("Early doors");
    const gold: PubRecipes = { ...RECIPES, links: [{ field: "Gold, pint", productKey: "gold|11 gal keg" }] };
    early.put([drink("Gold, pint", 3)], gold);
    const kept = keep("Gold");
    count(kept, 40);
    early.put([drink("Gold, pint", 4)], gold);
    early.put([drink("Gold, pint", 2)], gold);
    expect(onHand(kept)).toBe(40);
    expect(early.end("void")).toBe("saved:4");
    expect(onHand(kept)).toBe(40);
  });

  it("books 200 rounds of one pint as it books one round of 200 pints", () => {
    const [singles, large] = ["Bitter", "Porter"].map((name) => keep(name));
    const pint = (name: string) => JSON.stringify(tabPours(tabLineChanges([], [drink(`${name}, pint`, 1)]), { ...RECIPES, links: [{ field: `${name}, pint`, productKey: `${name.toLowerCase()}|11 gal keg` }] }));
    const one = open("Singles");
    expect(pg.sql(asServiceRole(`select count(*) filter (where c->>'outcome' = 'saved') from generate_series(1, 200) n,
      lateral public.change_pub_tab_stock(array['${PUB}'], ${writers([USER, STAFF])}, '${STAFF}', '${one}', n - 1, 'open',
        jsonb_build_array(jsonb_build_object('field', 'Bitter, pint', 'name', 'Bitter', 'quantity', n, 'unitPence', 620)), gen_random_uuid(), '${pint("Bitter")}'::jsonb) c`))).toBe("200");
    const tab = tabOf("Party");
    tab.put([drink("Porter, pint", 200)], { ...RECIPES, links: [{ field: "Porter, pint", productKey: "porter|11 gal keg" }] });
    const sum = (line: string) => pg.sql(`select count(*) || ':' || sum(tenths) from public.pub_stock_moves where line_id = '${line}'`);
    expect(sum(singles!)).toBe("200:-22.727200");
    expect(sum(large!)).toBe("1:-22.727200");
  });

  it("books a figure the record cannot hold in one move in parts, and puts all of it back", () => {
    const wine = keep("House red", "75 cl bottle");
    count(wine, 9990);
    const bottles = { ...RECIPES, links: [{ field: "House red, bottle", productKey: "house red|75 cl bottle" }] };
    const tab = tabOf("Wedding");
    // 999 bottles are 9990 tenths: the most one move holds. One more bottle is its own move.
    tab.put([drink("House red, bottle", 999, 2400)], bottles);
    tab.put([drink("House red, bottle", 999, 2400), drink("House red, bottle", 1, 2500)], bottles);
    expect(booked(wine)).toBe("sale:-9990,sale:-10");
    expect(tab.end("void")).toBe("saved:3");
    expect(onHand(wine)).toBe(9990);
    // A pour larger than one move is split, and every part has its own key.
    const big = tabOf("Hall");
    const round = key();
    expect(pg.sql(change(big.id, 0, "open", [drink("House red, bottle", 999, 2400)], [{ field: "House red, bottle", unitPence: 2400, product: "house red|75 cl bottle", micro: 25_000_000_005 }], round))).toBe("saved:1");
    expect(pg.sql(`select string_agg(trim_scale(tenths) || right(key, 2), ',' order by seq) from public.pub_stock_moves where key like 'tab:${big.id}:%'`))
      .toBe(`-9990${round.slice(-2)},-9990.1,-5020.000005.2`);
    expect(pg.sql(change(big.id, 1, "void", []))).toBe("saved:2");
    expect(pg.sql(`select count(*) || ':' || sum(tenths) from public.pub_stock_moves where key like 'tab:${big.id}:%'`)).toBe("6:0.000000");
  });

  it("lets two tabs pour from the same kegs at one instant, and saves a tab change with no stock move when a stock line stays locked", async () => {
    const keg = pg.sql("select id from public.pub_stock_lines where name = 'Stout'");
    const mild = keep("Mild");
    count(keg, 100);
    count(mild, 100);
    // Each round names the two kegs in the other order. Every one is saved, and none waits on another for good.
    const tabs = Array.from({ length: 6 }, (_, at) => tabOf(`Table ${at}`));
    const rounds = tabs.map((tab, at) => (at % 2 ? [drink("Mild, pint", 1), ...stout(1)] : [...stout(1), drink("Mild, pint", 1)]));
    const saved = await pg.concurrentResults(tabs.map((tab, at) => tab.statement(rounds[at]!)));
    saved.forEach((said, at) => tabs[at]!.took(said, rounds[at]!, "open"));
    expect(saved).toEqual(tabs.map(() => "saved:1"));
    expect([onHand(keg), onHand(mild)]).toEqual([tenths(100 - 6 * PINT), tenths(100 - 6 * PINT)]);

    // Another request holds the keg's row and does not let go: a delivery that is saved and not yet committed.
    const delivery = await hold(`select public.append_pub_stock_moves('${PUB}', array['${PUB}'], ${writers([USER, STAFF])}, '${STAFF}',
      '[{"line_key":"stout|11 gal keg","kind":"delivery","tenths":10,"key":"drop-0347-0001"}]'::jsonb)`, "service_role", "commit", pg);
    const round = key();
    try {
      // A close takes no stock line, so it is saved at once. The read of the tabs is not held either.
      expect(pg.sql(`set lock_timeout = '500ms'; ${change(tabs[1]!.id, 1, "closed", [])}`)).toBe("saved:2");
      expect(pg.sql(asServiceRole(`set lock_timeout = '500ms'; select count(*) from public.pub_tabs where status = 'open' and label ~ '^Table [0-5]$'`))).toBe("5");
      // A round, a drink that comes off and a void each wait one second for the keg, and are then saved with no stock move.
      expect(tabs[0]!.put([...stout(3), drink("Mild, pint", 1)], RECIPES, round)).toBe("saved:2");
      expect(tabs[2]!.put([drink("Mild, pint", 1)])).toBe("saved:2");
      expect(tabs[3]!.end("void")).toBe("saved:2");
      // The attempt is on the tab, so the same round sent again changes nothing.
      expect(pg.sql(change(tabs[0]!.id, 1, "open", [...stout(3), drink("Mild, pint", 1)], tabPours(tabLineChanges(rounds[0]!, [...stout(3), drink("Mild, pint", 1)]), RECIPES), round))).toBe("repeated:2");
    } finally {
      await delivery.finish();
    }
    // Nothing of those three changes is in the record: not the two pints, not the pint that came off, and neither keg of the void.
    expect([onHand(keg), onHand(mild)]).toEqual([tenths(110 - 6 * PINT), tenths(100 - 6 * PINT)]);
    expect(pg.sql(`select count(*) from public.pub_stock_moves where key like '%${round}%'`)).toBe("0");
    // The wait was the function's own, and it leaves the session as it found it.
    expect(pg.sql(asServiceRole(`set lock_timeout = '7s'; ${call(tabs[4]!.id, 1, "open", [...stout(2), drink("Mild, pint", 1)], tabPours(tabLineChanges(rounds[4]!, [...stout(2), drink("Mild, pint", 1)]), RECIPES))}; show lock_timeout`))).toContain("7s");

    // The cellar counts the keg, and the count is saved and not yet committed. A pint that comes off a tab does not wait for it for long.
    const counting = await hold(`select public.count_pub_stock_line('${PUB}', array['${PUB}'], ${writers([USER, STAFF])}, '${STAFF}', '${keg}', 'stout|11 gal keg', 90)`, "service_role", "commit", pg);
    try {
      expect(tabs[5]!.put([drink("Mild, pint", 1)])).toBe("saved:2");
    } finally {
      await counting.finish();
    }
    // The count holds that pint, so nothing goes back on top of it.
    expect(onHand(keg)).toBe(90);
  });

  it("saves a tab change when the stock record fails, with no stock move, and books it no second time", () => {
    const keg = pg.sql("select id from public.pub_stock_lines where name = 'Stout'");
    count(keg, 100);
    const tab = tabOf("Cellar door");
    const other = tabOf("Hatch");
    tab.put(stout(2));
    other.put(stout(1));
    // The stock record fails on every write.
    pg.sql(`alter function ${APPEND} rename to append_pub_stock_moves_kept`);
    pg.sql(`create function public.append_pub_stock_moves(p_venue_id text, p_venue_ids text[], p_writers uuid[], p_written_by uuid, p_moves jsonb) returns integer
      language plpgsql as $$ begin raise exception 'the stock record is down'; end $$`);
    // A round is saved under its attempt key. So are a drink that comes off, a void and a close.
    const round = key();
    expect(tab.put(stout(5), RECIPES, round)).toBe("saved:2");
    expect(pg.sql(`select revision || ':' || (lines->0->>'quantity') || ':' || ('${round}' = any (change_keys)) from public.pub_tabs where id = '${tab.id}'`)).toBe("2:5:true");
    expect(tab.put(stout(4))).toBe("saved:3");
    expect(other.end("void")).toBe("saved:2");
    expect(onHand(keg)).toBe(tenths(100 - 3 * PINT));
    // The stock record works again. The round that was saved without its stock is sent again: it changes nothing and books nothing.
    pg.sql(`drop function ${APPEND}`);
    pg.sql(`alter function public.append_pub_stock_moves_kept(text,text[],uuid[],uuid,jsonb) rename to append_pub_stock_moves`);
    expect(pg.sql(change(tab.id, 1, "open", stout(5), tabPours(tabLineChanges(stout(2), stout(5)), RECIPES), round))).toBe("repeated:3");
    expect(onHand(keg)).toBe(tenths(100 - 3 * PINT));
    // A figure the app sends wrong is the stock's fault, not the tab's: the round is saved.
    expect(pg.sql(change(tab.id, 3, "open", stout(6), [{ field: "Stout, pint", unitPence: 620, product: "stout|11 gal keg", micro: "a lot" as unknown as number }]))).toBe("saved:4");
    expect(pg.sql(change(tab.id, 4, "closed", []))).toBe("saved:5");
    expect(onHand(keg)).toBe(tenths(100 - 3 * PINT));
    // With no stock record at all the tab changes and books nothing.
    pg.sql(`alter function ${APPEND} rename to append_pub_stock_moves_kept`);
    const dry = tabOf("Dry");
    expect(dry.put(stout(3))).toBe("saved:1");
    expect(dry.put(stout(1))).toBe("saved:2");
    expect(dry.end("void")).toBe("saved:3");
    pg.sql(`alter function public.append_pub_stock_moves_kept(text,text[],uuid[],uuid,jsonb) rename to append_pub_stock_moves`);
    expect(onHand(keg)).toBe(tenths(100 - 3 * PINT));
  });

  it("changes nothing for a caller who does not run the pub, and gives a browser role nothing", async () => {
    const keg = pg.sql("select id from public.pub_stock_lines where name = 'Stout'");
    const tab = tabOf("Lounge");
    const before = pg.sql(`select count(*) from public.pub_stock_moves`);
    const pours = tabPours(tabLineChanges([], stout(2)), RECIPES);
    // An account that does not run the pub, as the writer or as one of the accounts the call names.
    expect(pg.sql(change(tab.id, 0, "open", stout(2), pours, key(), LATER))).toBe("");
    expect(pg.sql(change(tab.id, 0, "open", stout(2), pours, key(), LATER, [LATER]))).toBe("");
    for (const [role, sub] of [["anon", null], ["authenticated", USER]] as const) {
      expect((await pg.attempt(asBrowserRole(role, sub, call(tab.id, 0, "open", stout(2), pours)))).ok).toBe(false);
    }
    expect(pg.sql(`select revision || ':' || lines::text from public.pub_tabs where id = '${tab.id}'`)).toBe("0:[]");
    expect(pg.sql(`select count(*) from public.pub_stock_moves`)).toBe(before);
    // A later operator's tab takes nothing from the earlier operator's keg.
    const theirs = pg.sql(asServiceRole(`select id from public.open_pub_tab('${PUB}', array['${PUB}'], ${writers([LATER])}, '${LATER}', 'Bar', 80, gen_random_uuid())`));
    expect(pg.sql(change(theirs, 0, "open", stout(2), pours, key(), LATER, [LATER]))).toBe("saved:1");
    expect(pg.sql(`select count(*) from public.pub_stock_moves where key like 'tab:${theirs}:%'`)).toBe("0");
    expect(keg).not.toBe("");
  });

  it("rolls back and applies again in either order, and leaves nothing behind", async () => {
    const rollback = (name: string) => pg.applyFile(resolve(MIGRATIONS, `rollback/${name}_rollback.sql`));
    const apply = (name: string) => pg.applyFile(resolve(MIGRATIONS, `${name}.sql`));
    /** Whether the function is there, the stock record's column, which this file never changes, and whether the function's index is there. */
    const left = () => pg.sql(`select (to_regprocedure('${CHANGE}') is not null) || ':' || coalesce((select numeric_scale::text from information_schema.columns
      where table_schema = 'public' and table_name = 'pub_stock_moves' and column_name = 'tenths'), 'none')
      || ':' || (to_regclass('public.pub_stock_moves_tab_key_idx') is not null)`);
    const keg = pg.sql("select id from public.pub_stock_lines where name = 'Stout'");
    count(keg, 100);
    const tab = tabOf("Last orders");
    tab.put(stout(1));
    const moves = pg.sql("select count(*) || ':' || sum(tenths) from public.pub_stock_moves");
    expect(left()).toBe("true:6:true");

    // 0347 alone: the function goes. The record keeps every move as it was, and the tab still changes by the function of 0345.
    rollback("20261228103000_0347_pub_tab_stock");
    expect(left()).toBe("false:6:false");
    expect(bookedBy(tab.id)).toBe("sale:-0.113636");
    expect(pg.sql("select count(*) || ':' || sum(tenths) from public.pub_stock_moves")).toBe(moves);
    expect(pg.sql(asServiceRole(`select c->>'outcome' from public.change_pub_tab(array['${PUB}'], ${writers([USER, STAFF])}, '${tab.id}', 1, 'open', '${JSON.stringify(stout(2))}'::jsonb, gen_random_uuid()) c`))).toBe("saved");
    apply("20261228103000_0347_pub_tab_stock");
    expect(left()).toBe("true:6:true");

    // 0345 first: its rollback takes the function of 0347 and its index with it, so 0347 applies again with or without its own rollback.
    rollback("20261228101000_0345_pub_tabs");
    expect(left()).toBe("false:6:false");
    // The tabs are gone. What they booked on the stock record stays.
    expect(bookedBy(tab.id)).toBe("sale:-0.113636");
    expect(pg.expectRefusal(`\\i ${resolve(MIGRATIONS, "20261228103000_0347_pub_tab_stock.sql")}`)).toContain("Apply 0344");
    rollback("20261228103000_0347_pub_tab_stock");
    expect(left()).toBe("false:6:false");
    expect(pg.sql(`select count(*) from pg_proc where proname like '%pub_tab%'`)).toBe("0");
    apply("20261228101000_0345_pub_tabs");
    apply("20261228103000_0347_pub_tab_stock");
    expect(left()).toBe("true:6:true");
    const again = tabOf("Open again");
    expect(again.put(stout(4))).toBe("saved:1");
    expect(bookedBy(again.id)).toBe("sale:-0.454544");
  });
});
