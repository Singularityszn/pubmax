import "server-only";

import menuData from "@/data/earlier_pub_menus.json";
import { earlierOperatorPageSource } from "@/lib/earlierOperatorMenus.server";
import { EARLIER_PAGE_SIZE, EARLIER_SEARCH_LENGTH, type EarlierChoice, type EarlierPage } from "@/lib/earlierMenu";

type PastDay = {
  drinks: number[];
  offers: number[];
  changes?: Record<number, number>;
};
type PubMenus = {
  days: Record<string, PastDay>;
  comparison?: { observedAt: string };
};
type PublishedMenus = {
  branches: Record<string, PubMenus>;
  products: [name: string, measure: string, pence: number, guest: 0 | 1][];
  offers: [title: string, choices: [name: string, measure: string, separatePence?: number][]][];
};

// Each day references printed choices in a shared list. A bundle total only
// travels with the quantity in its title. It cannot become a single price.
const menus = menuData as unknown as PublishedMenus;
const branches = new Map(Object.entries(menus.branches));

function words(text: string) {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[’']/g, "");
}

function oldDrinks(day: PastDay, comparison?: { observedAt: string }): EarlierChoice[] {
  return day.drinks.map(code => {
    const [name, measure, pence, guest] = menus.products[code]!;
    const later = day.changes?.[code];
    return {
      name, measure, pence,
      ...(guest && { guest: true }),
      ...(later && comparison && { later: { date: comparison.observedAt, pence: later } }),
    };
  });
}

function oldOffers(day: PastDay): EarlierChoice[] {
  return day.offers.flatMap(code => {
    const [offer, choices] = menus.offers[code]!;
    return choices.map(([name, measure, separatePence]) => ({
      name, measure, offer,
      ...(separatePence !== undefined && { separatePence }),
    }));
  });
}

export function earlierPage(id: string, query: URLSearchParams): EarlierPage | "invalid" | "missing" {
  const date = query.get("menu") ?? "";
  const view = query.get("view") ?? "drinks";
  const page = query.get("page") ?? "1";
  const search = query.get("q") ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^[1-9]\d{0,2}$/.test(page) ||
      (view !== "drinks" && view !== "offers" && view !== "changes") ||
      search.length > EARLIER_SEARCH_LENGTH ||
      [...query.keys()].some(key => !["menu", "view", "page", "q"].includes(key) || query.getAll(key).length !== 1)) {
    return "invalid";
  }
  const branch = branches.get(id);
  const day = branch?.days[date];
  const source = day && branch ? {
    choices: view === "offers" ? oldOffers(day) : oldDrinks(day, branch.comparison),
    hasOffers: day.offers.length > 0,
    hasChanges: !!day.changes,
  } : earlierOperatorPageSource(id, date, view === "offers");
  if (!source) return "missing";
  const { choices, hasOffers, hasChanges } = source;
  const terms = words(search.trim()).split(/\s+/).filter(Boolean);
  const matches = choices.filter(item => {
    if (view === "changes" && !("later" in item)) return false;
    if (!terms.length) return true;
    const text = words([item.name, item.measure, "offer" in item ? item.offer : ""].join(" "));
    return terms.every(term => text.includes(term));
  });
  const offset = (Number(page) - 1) * EARLIER_PAGE_SIZE;
  return {
    date, view, total: matches.length, hasOffers, hasChanges,
    items: matches.slice(offset, offset + EARLIER_PAGE_SIZE),
  };
}
