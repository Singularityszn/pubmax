// @vitest-environment jsdom

// The day book on the Tonight screen: a money figure comes only from a part that answered, a part that did not
// answer shows no zero, and each thing that needs the pub goes to where the person acts on it.

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import DayBook from "@/components/business/DayBook";
import type { DayBook as Book, DayNeed } from "@/lib/dayBook";

const NEEDS: DayNeed[] = [
  { kind: "table-requests", count: 2, section: "tonight", id: null },
  { kind: "tabs-left-open", count: 1, section: "tonight", id: "tab-9" },
  { kind: "stock-below-par", count: 4, section: "stock", id: null },
];
const BUSY: Book = {
  day: "2026-12-28", from: "2026-12-28T05:00:00.000Z", to: "2026-12-29T05:00:00.000Z", today: true, currency: "GBP",
  tabs: {
    ready: true, takingsPence: 128_450, closed: 31, voided: 1, open: { count: 3, pence: 4210, earlier: 1, earliestId: "tab-9" },
    drinks: { total: 212, top: [{ field: "Stout, pint", name: "Stout, pint", quantity: 88, pence: 54_560 }] },
  },
  stock: {
    ready: true, soldTenths: 9.05, deliveredTenths: 40, wasteTenths: 2, arrivals: { orders: 0, tenths: 0 }, counted: 3,
    lines: [{ name: "Stout", pack: "11 gal keg", soldTenths: 9.05, inTenths: 40, wasteTenths: 0 }], belowPar: { count: 4, id: null },
  },
  tables: { ready: true, waiting: 2, expected: { groups: 1, people: 8, held: 0 } },
  nights: { ready: true, nights: [{ kind: "event", title: "Quiz night", detail: "8pm" }] },
  needs: NEEDS,
};
const QUIET: Book = {
  ...BUSY,
  tabs: { ready: true, takingsPence: 0, closed: 0, voided: 0, open: { count: 0, pence: 0, earlier: 0, earliestId: null }, drinks: { total: 0, top: [] } },
  stock: { ready: true, soldTenths: 0, deliveredTenths: 0, wasteTenths: 0, arrivals: { orders: 0, tenths: 0 }, counted: 0, lines: [], belowPar: { count: 0, id: null } },
  tables: { ready: true, waiting: 0, expected: { groups: 0, people: 0, held: 0 } },
  nights: { ready: true, nights: [] },
  needs: [],
};

let host: HTMLDivElement;
let root: Root;
const went = vi.fn<(need: DayNeed) => void>();
const show = (book: Book | null, failed = false) => act(async () => {
  root.render(<DayBook read={{ venueId: "venue-1yd70c7", data: book && { book }, began: 1, at: 1, failed, refresh: () => {}, change: () => {} }} onGo={went} />);
});
const figures = () => Object.fromEntries([...host.querySelectorAll("dl > div")].map((row) => [row.querySelector("dt")!.textContent, row.querySelector("dd")!.textContent]));

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  went.mockClear();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("the day book on Tonight", () => {
  it("shows the day's figures and sends each need to its place", async () => {
    await show(BUSY);
    expect(figures()).toEqual({ Takings: "£1284.50", "Open tabs": "3£42.10", "Tables waiting": "2" });
    const needs = [...host.querySelectorAll<HTMLButtonElement>(".businessDayNeeds button")];
    expect(needs.map((need) => need.textContent)).toEqual(["2 table requests to answer", "1 tab left open overnight", "4 stock lines under par"]);
    for (const need of needs) act(() => need.click());
    expect(went.mock.calls.map(([need]) => need)).toEqual(NEEDS);
    // Day details and the on-demand profit report each start shut.
    const more = host.querySelectorAll("details");
    expect([more.length, more[0]!.open, more[0]!.textContent]).toEqual([2, false, expect.stringMatching(/212 drinks on 31 closed tabs\. 1 tab voided\. These sold most\..*Stout, 11 gal keg0\.91 sold4 in.*Quiz night/)]);

    // A pour too small to show is not "0 sold": that move is left out, and a line with no move left has no row.
    const line = { name: "Stout", pack: "11 gal keg", soldTenths: 0.04, inTenths: 0, wasteTenths: 0 };
    await show({ ...BUSY, stock: { ...BUSY.stock, lines: [line, { ...line, name: "Lager", wasteTenths: 1 }] } as Book["stock"] });
    expect([...host.querySelectorAll(".businessDayStock li")].map((row) => row.textContent)).toEqual(["Lager, 11 gal keg0.1 wasted"]);
    await show({ ...QUIET, stock: { ...QUIET.stock, lines: [line] } as Book["stock"] });
    expect([...host.querySelectorAll("summary")].map((row) => row.textContent)).toEqual(["Drinks profit and loss"]);

    // A quiet day can still look back at earlier profit reports.
    await show(QUIET);
    expect(figures()).toMatchObject({ Takings: "£0.00", "Open tabs": "0" });
    expect(host.textContent).toContain("Nothing needs you.");
    expect([...host.querySelectorAll("summary")].map((row) => row.textContent)).toEqual(["Drinks profit and loss"]);
  });

  it("shows no figure and no zero for a part that did not answer, and never says nothing needs the pub then", async () => {
    await show({ ...QUIET, tabs: { ready: false, failed: true }, stock: { ready: false, failed: true }, tables: { ...BUSY.tables } });
    expect(figures()).toEqual({ "Tables waiting": "2" });
    expect(host.textContent).toContain("We couldn't load your takings and your stock.");
    expect(host.textContent).not.toMatch(/£|Nothing needs you/);

    // A failed read of what is on is said too, and not shown as a day with nothing on.
    await show({ ...BUSY, nights: { ready: false, failed: true } });
    expect(host.textContent).toContain("We couldn't load what is on.");

    // Before the tabs and stock tables exist no part has anything to show: there is no section, not a heading over nothing.
    await show({ ...QUIET, tabs: { ready: false, failed: false }, stock: { ready: false, failed: false }, tables: { ...QUIET.tables } });
    expect(host.innerHTML).toBe("");
    // The first part with something in it brings the section.
    await show({ ...QUIET, tabs: { ready: false, failed: false }, stock: { ready: false, failed: false }, nights: BUSY.nights });
    expect(host.textContent).toBe("TodayMore about todayOn todayQuiz night8pm");

    // A slow first read keeps its place and shows no figure. One that failed says so in one line.
    await show(null);
    expect(host.textContent).toBe("TodayChecking today…");
    await show(null, true);
    expect(host.textContent).toBe("TodayWe couldn't load today.Try again");
    // A later read that fails keeps the figures.
    await show(BUSY, true);
    expect(figures().Takings).toBe("£1284.50");
  });
});
