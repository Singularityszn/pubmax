// The maths of a pub's tabs: what one change does to a tab, what a tab comes
// to and what the pub sold tonight. Money is whole pence. Then what one phone
// sends: a round is never sent twice by itself, a place opens one tab, and a
// tab of its own stays on screen until a later read leaves it out.

import { describe, expect, it } from "vitest";

import { openTabs, tabChanges, tabOpening, type ShownTab, type TabAnswer, type TabAttempt, type TabTrouble } from "@/components/business/tabChanges";
import { changeTab, cleanTabChange, cleanTabKey, cleanTabLabel, drinksSold, nightTotals, tabTotalPence, tradingNightStart, TAB_LINES_MAX, type TabChange, type TabLine } from "@/lib/pubTabs";
import { tabLineChanges, tabPours, type PubRecipes } from "@/lib/tabSales";

const GUINNESS: TabLine = { field: "Guinness, pint", name: "Guinness", quantity: 2, unitPence: 620 };
const HALF: TabLine = { field: "Guinness, half", name: "Guinness", quantity: 1, unitPence: 320 };
const WINE: TabLine = { field: "House red, 175 ml", name: "House red", quantity: 1, unitPence: 750 };
const open = (...lines: TabLine[]) => ({ status: "open" as const, lines });

describe("one change to a tab", () => {
  it("takes each change an open tab can take", () => {
    const cases: [TabLine[], TabChange, { status: string; lines: TabLine[] }][] = [
      [[], { type: "add", lines: [GUINNESS, WINE] }, open(GUINNESS, WINE)],
      // The same drink at the same price raises the line. A new price is a new line, and so is another serving.
      [[GUINNESS], { type: "add", lines: [{ ...GUINNESS, quantity: 3 }, { ...GUINNESS, unitPence: 650 }, HALF] },
        open({ ...GUINNESS, quantity: 5 }, { ...GUINNESS, unitPence: 650 }, HALF)],
      [[GUINNESS, WINE], { type: "quantity", line: 0, quantity: 1 }, open({ ...GUINNESS, quantity: 1 }, WINE)],
      [[GUINNESS, WINE], { type: "remove", line: 0 }, open(WINE)],
      [[GUINNESS], { type: "close" }, { status: "closed", lines: [GUINNESS] }],
      [[GUINNESS], { type: "void" }, { status: "void", lines: [GUINNESS] }],
      [[], { type: "void" }, { status: "void", lines: [] }],
    ];
    for (const [lines, change, after] of cases) expect(changeTab(open(...lines), change)).toEqual(after);
  });

  it("answers the same tab for a change it cannot take, and never changes the tab it was given", () => {
    const tab = open(GUINNESS);
    const full = open(...Array.from({ length: TAB_LINES_MAX }, (_, at) => ({ ...WINE, field: `Wine ${at}` })));
    expect(changeTab(tab, { type: "quantity", line: 1, quantity: 2 })).toBe(tab);
    // More of a drink is a round, and a round is an add: a quantity only goes down.
    for (const quantity of [GUINNESS.quantity, GUINNESS.quantity + 1]) expect(changeTab(tab, { type: "quantity", line: 0, quantity })).toBe(tab);
    expect(changeTab(tab, { type: "remove", line: 1 })).toBe(tab);
    expect(changeTab(tab, { type: "add", lines: [{ ...GUINNESS, quantity: 998 }] })).toBe(tab);
    expect(changeTab(full, { type: "add", lines: [GUINNESS] })).toBe(full);
    // A tab with no drinks sold nothing. It is voided, never closed.
    const empty = open();
    expect(changeTab(empty, { type: "close" })).toBe(empty);
    expect(changeTab(full, { type: "add", lines: [{ ...WINE, field: "Wine 3" }] })).not.toBe(full);
    changeTab(tab, { type: "add", lines: [GUINNESS] });
    expect(tab).toEqual(open(GUINNESS));
    // Closed and void are final.
    for (const status of ["closed", "void"] as const) {
      const done = { status, lines: [GUINNESS] };
      for (const change of [{ type: "add", lines: [WINE] }, { type: "quantity", line: 0, quantity: 1 }, { type: "remove", line: 0 }, { type: "close" }, { type: "void" }] as TabChange[]) {
        expect(changeTab(done, change)).toBe(done);
      }
    }
  });

  it("reads a change from a request, and refuses one with a part missing or out of range", () => {
    expect(cleanTabChange({ type: "add", lines: [{ field: " Guinness,  pint ", quantity: 2, unitPence: 620, guest: "Sam" }] }))
      .toEqual({ type: "add", lines: [{ field: "Guinness, pint", name: "Guinness, pint", quantity: 2, unitPence: 620 }] });
    expect(cleanTabChange({ type: "add", lines: [{ ...GUINNESS, unitPence: 0 }] })).not.toBeNull();
    expect(cleanTabChange({ type: "close", lines: [GUINNESS] })).toEqual({ type: "close" });
    for (const refused of [null, "close", {}, { type: "reopen" }, { type: "add" }, { type: "add", lines: [] },
      { type: "add", lines: [GUINNESS, { ...WINE, field: "" }] }, { type: "add", lines: [{ ...GUINNESS, quantity: 0 }] },
      { type: "add", lines: [{ ...GUINNESS, quantity: 1.5 }] }, { type: "add", lines: [{ ...GUINNESS, quantity: 1000 }] },
      { type: "add", lines: [{ ...GUINNESS, unitPence: 6.2 }] }, { type: "add", lines: [{ ...GUINNESS, unitPence: -1 }] },
      { type: "add", lines: [{ ...GUINNESS, unitPence: 50_001 }] }, { type: "add", lines: Array.from({ length: TAB_LINES_MAX + 1 }, () => GUINNESS) },
      { type: "quantity", line: 0 }, { type: "quantity", line: -1, quantity: 1 }, { type: "quantity", line: 0, quantity: 0 }, { type: "remove" }, { type: "remove", line: "0" }]) {
      expect(cleanTabChange(refused)).toBeNull();
    }
  });

  it("keeps a label to a short place name", () => {
    expect(cleanTabLabel("  Table   4 ")).toBe("Table 4");
    expect(cleanTabLabel("Garden, the long bench by the back wall")).toBe("Garden, the long bench b");
    expect(cleanTabLabel("   ")).toBe("");
    expect(cleanTabLabel(4)).toBe("");
  });
});

describe("what a tab comes to and what the pub sold", () => {
  it("totals a tab in whole pence", () => {
    expect(tabTotalPence([])).toBe(0);
    expect(tabTotalPence([GUINNESS, HALF, { ...WINE, quantity: 3 }])).toBe(2 * 620 + 320 + 3 * 750);
  });

  it("totals a night from its closed tabs only, one row for each drink and serving", () => {
    const night = nightTotals([
      { status: "closed", lines: [GUINNESS, WINE] },
      { status: "closed", lines: [{ ...GUINNESS, quantity: 3, unitPence: 650 }, HALF] },
      { status: "closed", lines: [] },
      { status: "open", lines: [{ ...WINE, quantity: 9 }] },
      { status: "void", lines: [{ ...GUINNESS, quantity: 50 }] },
    ]);
    expect(night).toEqual({
      tabs: 3,
      drinks: [
        { field: "Guinness, pint", name: "Guinness", quantity: 5, pence: 2 * 620 + 3 * 650 },
        { field: "Guinness, half", name: "Guinness", quantity: 1, pence: 320 },
        { field: "House red, 175 ml", name: "House red", quantity: 1, pence: 750 },
      ],
      takingsPence: 2 * 620 + 3 * 650 + 320 + 750,
    });
    expect(nightTotals([])).toEqual({ tabs: 0, drinks: [], takingsPence: 0 });
    expect(drinksSold([{ lines: [HALF] }])).toEqual([{ field: "Guinness, half", name: "Guinness", quantity: 1, pence: 320 }]);
  });

  it("starts a trading night at 05:00 on the London clock, in winter and in summer", () => {
    const start = (now: string) => tradingNightStart(new Date(now)).toISOString();
    expect(start("2026-12-27T21:30:00.000Z")).toBe("2026-12-27T05:00:00.000Z");
    expect(start("2026-12-28T01:15:00.000Z")).toBe("2026-12-27T05:00:00.000Z");
    expect(start("2026-12-28T05:00:00.000Z")).toBe("2026-12-28T05:00:00.000Z");
    expect(start("2026-07-11T22:00:00.000Z")).toBe("2026-07-11T04:00:00.000Z");
    expect(start("2026-07-12T03:59:59.000Z")).toBe("2026-07-11T04:00:00.000Z");
  });

  it("starts the night at 05:00 as the clock read then, on the nights the clocks change", () => {
    const start = (now: string) => tradingNightStart(new Date(now)).toISOString();
    // 28 Mar 2027, clocks forward at 01:00 GMT. The night began on Saturday at 05:00 GMT.
    for (const now of ["2027-03-28T00:30:00.000Z", "2027-03-28T01:30:00.000Z", "2027-03-28T03:59:59.000Z"]) expect(start(now)).toBe("2027-03-27T05:00:00.000Z");
    expect(start("2027-03-28T04:00:00.000Z")).toBe("2027-03-28T04:00:00.000Z");
    // 31 Oct 2027, clocks back at 02:00 BST. The night began on Saturday at 05:00 BST, and it is an hour longer.
    for (const now of ["2027-10-31T00:30:00.000Z", "2027-10-31T01:30:00.000Z", "2027-10-31T04:59:59.000Z"]) expect(start(now)).toBe("2027-10-30T04:00:00.000Z");
    expect(start("2027-10-31T05:00:00.000Z")).toBe("2027-10-31T05:00:00.000Z");
  });

  it("reads the key of an attempt only when it is a uuid", () => {
    expect(cleanTabKey("A3410000-0000-4000-8000-00000000000F")).toBe("a3410000-0000-4000-8000-00000000000f");
    for (const value of ["", "table-4", " a3410000-0000-4000-8000-00000000000f", 7, null, undefined, {}]) expect(cleanTabKey(value)).toBeNull();
  });
});

describe("what a round takes out of the pub's stock", () => {
  const KEG = "guinness|11 gal keg";
  const RECIPES: PubRecipes = {
    links: [{ field: GUINNESS.field, productKey: KEG }, { field: HALF.field, productKey: KEG }, { field: "Peroni, pint", productKey: "peroni|24 x 330 ml" }],
    specs: [{ field: "Black velvet", parts: [{ productKey: KEG, ml: 142 }, { productKey: "fizz|75 cl bottle", ml: 125 }, { productKey: "syrup|case", ml: 5 }] }],
    spiritMeasureMl: 25,
  };
  /** One pint is 1/88 of an 11 gallon keg, in millionths of a tenth. No draught loss is in it. */
  const PINT = 113_636;

  it("tells a tab's lines apart by the drink and its price, and says which hold more or fewer drinks", () => {
    const dearer = { ...GUINNESS, quantity: 1, unitPence: 650 };
    expect(tabLineChanges([GUINNESS, WINE, HALF], [{ ...GUINNESS, quantity: 5 }, dearer, HALF])).toEqual([
      { field: GUINNESS.field, unitPence: 620, was: 2, now: 5 },
      { field: WINE.field, unitPence: 750, was: 1, now: 0 },
      { field: GUINNESS.field, unitPence: 650, was: 0, now: 1 },
    ]);
    expect(tabLineChanges([GUINNESS, WINE], [WINE, GUINNESS])).toEqual([]);
  });

  it("pours only the drinks a change adds, each by what the pub wrote down, and nothing it would have to guess", () => {
    const pours = (before: TabLine[], after: TabLine[]) => tabPours(tabLineChanges(before, after), RECIPES);
    expect(pours([], [GUINNESS, HALF])).toEqual([
      { field: GUINNESS.field, unitPence: 620, product: KEG, micro: 2 * PINT },
      { field: HALF.field, unitPence: 320, product: KEG, micro: PINT / 2 },
    ]);
    // Three more on a line that held two pour three. Drinks that come off, and a tab that only changes order, pour nothing.
    expect(pours([GUINNESS], [{ ...GUINNESS, quantity: 5 }])).toEqual([{ field: GUINNESS.field, unitPence: 620, product: KEG, micro: 3 * PINT }]);
    expect(pours([{ ...GUINNESS, quantity: 5 }, WINE], [GUINNESS])).toEqual([]);
    // A mixed drink pours each ingredient whose pack names a size. A drink with no recipe, and a pint from a case of bottles, pour nothing.
    const velvet = { field: "Black velvet", name: "Black velvet", quantity: 2, unitPence: 900 };
    expect(pours([], [velvet, WINE, { field: "Peroni, pint", name: "Peroni", quantity: 1, unitPence: 650 }])).toEqual([
      { field: "Black velvet", unitPence: 900, product: KEG, micro: 2 * 28_409 },
      { field: "Black velvet", unitPence: 900, product: "fizz|75 cl bottle", micro: 2 * 1_666_667 },
    ]);
    // One drink's share is rounded once, so 200 rounds of one pint take what one round of 200 pints takes.
    const single = pours([], [{ ...GUINNESS, quantity: 1 }])[0]!.micro;
    expect(pours([], [{ ...GUINNESS, quantity: 200 }])[0]!.micro).toBe(200 * single);
  });
});

describe("what one phone sends", () => {
  const tab = (revision: number, quantity = 0, id = "tab-1"): ShownTab => ({
    id, label: "Table 4", status: "open", revision, totalPence: quantity * 620, openedAt: "", closedAt: null,
    lines: quantity ? [{ ...GUINNESS, quantity }] : [],
  });
  const round = () => ({ type: "add" as const, lines: [{ ...GUINNESS, quantity: 1 }] });
  function phone(answers: (TabAnswer | "never")[], waitMs?: number) {
    const sent: TabAttempt[] = [];
    const stops: AbortSignal[] = [];
    const troubles: (TabTrouble | null)[] = [];
    const saving: string[] = [];
    const changes = tabChanges({
      send: (attempt, stop) => {
        sent.push(attempt);
        stops.push(stop);
        const answer = answers.shift() ?? null;
        return answer === "never" ? new Promise<TabAnswer>(() => {}) : Promise.resolve(answer);
      },
      onTab: () => {},
      onTrouble: (_id, trouble) => troubles.push(trouble),
      onSaving: (id, now) => saving.push(`${id} ${now ? "saving" : "saved"}`),
      waitMs,
    });
    changes.see([tab(1), tab(1, 0, "tab-2")]);
    return { changes, sent, stops, troubles, saving };
  }

  it("sends a lost round again with the same key, and only when the person asks", async () => {
    const { changes, sent, troubles } = phone([null, { status: 200, body: { tab: tab(2, 1) } }]);
    // Two more taps wait behind the round whose answer is lost. They were made on a tab the phone no longer trusts.
    const taps = [changes.change("tab-1", round), changes.change("tab-1", round), changes.change("tab-1", round)];
    expect(await Promise.all(taps)).toEqual([null, null, null]);
    expect(sent).toHaveLength(1);
    const lost = troubles.at(-1);
    if (lost?.kind !== "failed" || !lost.again) throw new Error("a lost answer offers the same attempt again");
    lost.again();
    await changes.change("tab-1", () => null);
    expect(sent.map((attempt) => attempt.key)).toEqual([sent[0]!.key, sent[0]!.key]);
    expect(troubles.at(-1)).toBeNull();
    // The next tap works from the saved tab, with a key of its own.
    await changes.change("tab-1", round);
    expect(sent[2]).toMatchObject({ revision: 2 });
    expect(sent[2]!.key).not.toBe(sent[0]!.key);
  });

  it("never sends a round again after another phone changed the tab, or after the server refused it", async () => {
    const theirs = tab(5, 3);
    const { changes, sent, troubles } = phone([
      { status: 409, body: { error: { code: "TAB_CHANGED" }, details: { tab: theirs } } },
      { status: 400, body: { error: { code: "INVALID_TAB_CHANGE", message: "That change does not fit this tab." } } },
    ]);
    expect(await Promise.all([changes.change("tab-1", round), changes.change("tab-1", round)])).toEqual([null, null]);
    expect(sent).toHaveLength(1);
    expect(troubles.at(-1)).toEqual({ kind: "changed", tab: theirs });
    // The person adds the round again: a new key, on the tab as the other phone left it.
    await changes.change("tab-1", round);
    expect(sent[1]).toMatchObject({ revision: 5 });
    expect(sent[1]!.key).not.toBe(sent[0]!.key);
    expect(troubles.at(-1)).toEqual({ kind: "failed", tab: theirs, message: "That change does not fit this tab.", again: null });
  });

  it("gives up a request that never answers, and holds no other tab behind it", async () => {
    const { changes, sent, stops, troubles, saving } = phone(["never", { status: 200, body: { tab: tab(2, 1, "tab-2") } }, { status: 200, body: { tab: tab(2, 1) } }], 0);
    const hung = changes.change("tab-1", round);
    // The bar's round goes out while the table's is still out.
    expect(await changes.change("tab-2", round)).toMatchObject({ id: "tab-2", revision: 2 });
    expect(await hung).toBeNull();
    expect(stops[0]!.aborted).toBe(true);
    expect(saving).toEqual(["tab-1 saving", "tab-2 saving", "tab-2 saved", "tab-1 saved"]);
    // The round may be saved all the same, so it is a lost answer: the same key again, when the person asks.
    const lost = troubles.at(-1);
    if (lost?.kind !== "failed" || !lost.again) throw new Error("a request with no answer offers the same attempt again");
    lost.again();
    await changes.change("tab-1", () => null);
    expect(sent.map((attempt) => `${attempt.id} ${attempt.key === sent[0]!.key ? "first key" : "new key"}`)).toEqual(["tab-1 first key", "tab-2 new key", "tab-1 first key"]);
  });

  it("keeps a tab of its own on screen until a read that began after it leaves it out", () => {
    const table = tab(0);
    const mine = { "tab-1": { tab: table, at: 200 } };
    // The read began before the tab opened, or the reads after it failed: the last good read does not hold the tab yet.
    expect(openTabs([], 100, mine)).toEqual([table]);
    expect(openTabs([tab(0, 0, "tab-2")], 100, mine).map((row) => row.id)).toEqual(["tab-2", "tab-1"]);
    // A read that began after it and does not hold it: another phone closed or voided it.
    expect(openTabs([], 300, mine)).toEqual([]);
    // Our own answer wins over a read with an older revision, and a tab we closed leaves a read that still holds it open.
    expect(openTabs([tab(1)], 300, { "tab-1": { tab: tab(2, 1), at: 200 } })).toEqual([tab(2, 1)]);
    expect(openTabs([tab(3, 2)], 300, { "tab-1": { tab: tab(2, 1), at: 200 } })).toEqual([tab(3, 2)]);
    expect(openTabs([tab(1)], 100, { "tab-1": { tab: { ...tab(2, 1), status: "closed" }, at: 200 } })).toEqual([]);
  });

  it("opens one tab for a place however often the person presses after a lost answer", async () => {
    const sent: { key: string; label: string }[] = [];
    const opened = (status: ShownTab["status"] = "open") => ({ status: 201, body: { tab: { ...tab(0), status } } });
    const answers: TabAnswer[] = [
      null, { status: 503, body: null }, opened(),
      { status: 400, body: { error: { code: "TABS_FULL", message: "A pub keeps 80 tabs open. Close one first." } } }, opened(),
      null, opened("closed"), opened(),
    ];
    const open = tabOpening({ send: async (attempt) => { sent.push(attempt); return answers.shift() ?? null; } });
    const keys = () => sent.map((attempt) => sent.findIndex((first) => first.key === attempt.key));

    // No answer twice, and the place typed again with other spacing: the same key each time.
    expect(await open("Table 4")).toEqual({ message: "We did not hear back. Try again and it counts once.", lost: true });
    expect(await open(" Table  4 ")).toMatchObject({ lost: true });
    expect(await open("Table 4")).toEqual({ tab: tab(0) });
    expect(keys()).toEqual([0, 0, 0]);
    // A refusal ends the attempt, and so does an answer: the next press is a new tab.
    expect(await open("Table 4")).toEqual({ message: "A pub keeps 80 tabs open. Close one first.", lost: false });
    expect(await open("Table 4")).toEqual({ tab: tab(0) });
    expect(keys()).toEqual([0, 0, 0, 3, 4]);
    // The lost send did open the tab and another phone closed it since. The person wants an open tab, so one more goes out with a new key.
    expect(await open("Garden")).toMatchObject({ lost: true });
    expect(await open("Garden")).toEqual({ tab: tab(0) });
    expect(keys()).toEqual([0, 0, 0, 3, 4, 5, 5, 7]);
    expect(sent.map((attempt) => attempt.label)).toEqual(["Table 4", "Table 4", "Table 4", "Table 4", "Table 4", "Garden", "Garden", "Garden"]);
  });
});
