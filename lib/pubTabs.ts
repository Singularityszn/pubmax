// A pub's tabs: what each table and the bar has ordered tonight, and what the
// pub sold. Pure.
//
// A TAB IS FOR A PLACE in the pub ("Table 4", "Bar", "Garden"). Its label is free text of TAB_LABEL_MAX
// characters: the screen asks for a table or a place, and nothing checks the words. A tab has no field
// for a drinker's name, phone, email or account, and no payment.
//
// MONEY IS WHOLE PENCE in the pub's one currency. A line keeps the unit price
// it was added at, so a later price change never rewrites a tab.

import type { PriceCurrency } from "@/lib/formatGbp";
import { LONDON_DAY_MS, londonMsSinceMidnight } from "@/lib/londonHour";
import { cleanText } from "@/lib/textClean";

export const TABS_OPEN_MAX = 80;
export const TAB_LINES_MAX = 60;
export const TAB_LABEL_MAX = 24;
/** The price list keeps 60 characters for a drink and its serving. */
const FIELD_MAX = 60;
const QUANTITY_MAX = 999;
const UNIT_PENCE_MAX = 50_000;
const NIGHT_STARTS_MS = 5 * 60 * 60 * 1000;
const KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type TabStatus = "open" | "closed" | "void";
/** `field` is the drink and its serving, as the pub's price list and recipes name it. */
export type TabLine = { field: string; name: string; quantity: number; unitPence: number };
export type Tab = {
  id: string;
  label: string;
  status: TabStatus;
  lines: TabLine[];
  /** It goes up by one with every change. A change names the revision it saw. */
  revision: number;
  openedAt: string;
  closedAt: string | null;
};
type TabState = Pick<Tab, "status" | "lines">;

export type TabChange =
  | { type: "add"; lines: TabLine[] }
  | { type: "quantity"; line: number; quantity: number }
  | { type: "remove"; line: number }
  | { type: "close" }
  | { type: "void" };

export type SoldDrink = { field: string; name: string; quantity: number; pence: number };
export type NightTotals = { tabs: number; drinks: SoldDrink[]; takingsPence: number };
export type BusinessTabs = {
  /** False until the tabs table exists. */
  ready: boolean;
  currency: PriceCurrency;
  open: (Tab & { totalPence: number })[];
  /** The tabs closed in this trading night, newest first. Empty when the read asked for the open tabs only. */
  closed: (Tab & { totalPence: number })[];
  night: NightTotals;
};

const whole = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;

/** What the pub typed for where a tab is, or "" when it typed nothing. Free text: it is cut to its length and nothing more. */
export function cleanTabLabel(value: unknown): string {
  return cleanText(value, TAB_LABEL_MAX);
}

/**
 * The key of one attempt to open or change a tab, or null. The phone makes a
 * uuid once for each attempt and sends it again on every retry, so an attempt
 * that arrives twice is written once.
 */
export function cleanTabKey(value: unknown): string | null {
  const key = typeof value === "string" ? value.toLowerCase() : "";
  return KEY.test(key) ? key : null;
}

function cleanTabLine(raw: unknown): TabLine | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const field = cleanText(row.field, FIELD_MAX);
  const name = cleanText(row.name, FIELD_MAX) || field;
  return field && whole(row.quantity, 1, QUANTITY_MAX) && whole(row.unitPence, 0, UNIT_PENCE_MAX)
    ? { field, name, quantity: row.quantity, unitPence: row.unitPence }
    : null;
}

/** The one change a request asks for, or null when a part of it is missing. */
export function cleanTabChange(raw: unknown): TabChange | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  switch (row.type) {
    case "add": {
      if (!Array.isArray(row.lines) || row.lines.length < 1 || row.lines.length > TAB_LINES_MAX) return null;
      const lines = row.lines.map(cleanTabLine);
      return lines.every((line) => line !== null) ? { type: "add", lines } : null;
    }
    case "quantity":
      return whole(row.line, 0, TAB_LINES_MAX - 1) && whole(row.quantity, 1, QUANTITY_MAX)
        ? { type: "quantity", line: row.line, quantity: row.quantity }
        : null;
    case "remove":
      return whole(row.line, 0, TAB_LINES_MAX - 1) ? { type: "remove", line: row.line } : null;
    case "close":
    case "void":
      return { type: row.type };
    default:
      return null;
  }
}

/**
 * The tab after one change. Only an open tab changes, and `closed` and `void`
 * are final. A change the tab cannot take answers the same object.
 * A round of a drink the tab holds at the same price raises that line, and at
 * another price it is a line of its own.
 * A tab with no drinks sold nothing, so it does not close: it is voided.
 */
export function changeTab<T extends TabState>(tab: T, change: TabChange): T | TabState {
  if (tab.status !== "open") return tab;
  switch (change.type) {
    case "add": {
      const lines = tab.lines.map((line) => ({ ...line }));
      for (const added of change.lines) {
        const held = lines.find((line) => line.field === added.field && line.unitPence === added.unitPence);
        if (held) held.quantity += added.quantity;
        else lines.push({ ...added });
      }
      return lines.length > TAB_LINES_MAX || lines.some((line) => line.quantity > QUANTITY_MAX) ? tab : { status: "open", lines };
    }
    // More of a drink is a new round, and a round is an `add`, which the pub's price list prices. This only takes drinks off.
    case "quantity":
      return change.quantity < (tab.lines[change.line]?.quantity ?? 0)
        ? { status: "open", lines: tab.lines.map((line, at) => (at === change.line ? { ...line, quantity: change.quantity } : line)) }
        : tab;
    case "remove":
      return change.line < tab.lines.length ? { status: "open", lines: tab.lines.filter((_, at) => at !== change.line) } : tab;
    case "close":
      return tab.lines.length ? { status: "closed", lines: tab.lines } : tab;
    case "void":
      return { status: "void", lines: tab.lines };
    default: {
      const unreachable: never = change;
      return unreachable;
    }
  }
}

/** A drink of a round whose price is not the pub's price now. `unitPence` is that price, or null for a drink the list does not hold. */
export type RoundPrice = { field: string; unitPence: number | null };

/**
 * The drinks of a round that the pub's price list does not sell at the price sent, with the price it holds now.
 * `listed` is that list in whole pence, by drink and serving. None means the round is priced as the pub prices it.
 */
export function roundPrices(lines: readonly TabLine[], listed: ReadonlyMap<string, number>): RoundPrice[] {
  return lines.filter((line) => listed.get(line.field) !== line.unitPence).map((line) => ({ field: line.field, unitPence: listed.get(line.field) ?? null }));
}

export function tabTotalPence(lines: readonly TabLine[]): number {
  return lines.reduce((sum, line) => sum + line.quantity * line.unitPence, 0);
}

/**
 * What these tabs sold, one row for each drink, most sold first.
 *
 * THE STOCK SEAM. A closed tab is a sale, and `field` is the key of the pub's
 * recipes (pub_drink_specs). The stock ledger will turn each row of one closed
 * tab into `sale` moves through those recipes. Nothing moves stock today.
 */
export function drinksSold(tabs: readonly Pick<Tab, "lines">[]): SoldDrink[] {
  const sold = new Map<string, SoldDrink>();
  for (const line of tabs.flatMap((tab) => tab.lines)) {
    const drink = sold.get(line.field) ?? { field: line.field, name: line.name, quantity: 0, pence: 0 };
    drink.quantity += line.quantity;
    drink.pence += line.quantity * line.unitPence;
    sold.set(line.field, drink);
  }
  return [...sold.values()].sort((a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name));
}

/** What the pub sold on its closed tabs. An open tab and a void tab count for nothing. */
export function nightTotals(tabs: readonly TabState[]): NightTotals {
  const closed = tabs.filter((tab) => tab.status === "closed");
  const drinks = drinksSold(closed);
  return { tabs: closed.length, drinks, takingsPence: drinks.reduce((sum, drink) => sum + drink.pence, 0) };
}

/**
 * When this trading night began: the last 05:00 on the London clock, so a tab
 * closed after midnight still belongs to tonight. The clocks change before
 * 05:00, so the first step can land an hour off 05:00, and the second step
 * puts it on 05:00 with the offset of that morning.
 */
export function tradingNightStart(now: Date): Date {
  const near = now.getTime() - ((londonMsSinceMidnight(now) - NIGHT_STARTS_MS + LONDON_DAY_MS) % LONDON_DAY_MS);
  return new Date(near + NIGHT_STARTS_MS - londonMsSinceMidnight(new Date(near)));
}
