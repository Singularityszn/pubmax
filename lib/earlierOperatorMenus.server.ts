import "server-only";

import earlierDates from "@/data/earlier_menu_dates.json";
import operatorMenus from "@/data/earlier_operator_menus.json";
import type { EarlierChoice, EarlierEdition } from "@/lib/earlierMenu";

// A PDF creation date identifies the document. It does not date an observation.
// Only the labels travel with the page. Prices use the paged history route.
const editions = new Map<string, EarlierEdition[]>(
  Object.entries(earlierDates).map(([id, dates]) => [id, dates.map(date => ({ date }))]),
);
const documents = new Map<string, typeof operatorMenus[number]>();
const londonVenues = new Map<string, string>();
for (const menu of operatorMenus) {
  const { venueId, londonId, date, note } = menu;
  // Only accept London links confirmed by both venue indexes. A matching
  // suffix alone would give the Windsor taproom a London address too.
  if (londonId) londonVenues.set(londonId, venueId);
  const dates = editions.get(venueId) ?? [];
  if (dates.some(item => item.date === date)) throw new Error("Duplicate earlier menu for " + venueId + " on " + date);
  dates.push({ date, pdfNote: note });
  dates.sort((a, b) => b.date.localeCompare(a.date));
  editions.set(venueId, dates);
  documents.set(venueId + "/" + date, menu);
}

export function earlierEditions(id: string) {
  return editions.get(londonVenues.get(id) ?? id);
}

export function earlierOperatorPageSource(id: string, date: string, offers: boolean) {
  const menu = documents.get((londonVenues.get(id) ?? id) + "/" + date);
  if (!menu) return;
  const choices: EarlierChoice[] = offers
    ? menu.offers.map(({ name, measure, offer }) => ({ name, measure, offer }))
    : menu.items.map(({ name, measure, pence }) => ({ name, measure, pence }));
  return { choices, hasOffers: menu.offers.length > 0, hasChanges: false };
}
