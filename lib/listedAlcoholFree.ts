import { DRINK_MEASURE_LABEL, type DrinkMeasure } from "@/lib/drinkMeasure";

/**
 * One listed alcohol-free price at one pub: [venue id, price in pounds, the day it was
 * read as `YYYY-MM-DD` or null, the publisher or null, the drink's own name or
 * null, the measure the source stated or null].
 */
export type ListedAlcoholFreeRow = readonly [
  venueId: string,
  priceGbp: number,
  observedOn: string | null,
  publisher: string | null,
  drinkLabel: string | null,
  measure: DrinkMeasure | null,
];

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The `YYYY-MM-DD` day of an ISO instant or day, or null when it does not parse. */
export function listedReadDay(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const day = value.trim().slice(0, 10);
  return DAY.test(day) && Number.isFinite(Date.parse(`${day}T12:00:00Z`)) ? day : null;
}

/** The words a price prints for its measure. */
export function listedMeasureLabel(measure: DrinkMeasure | null): string {
  return measure === null ? "Size not stated" : DRINK_MEASURE_LABEL[measure];
}
