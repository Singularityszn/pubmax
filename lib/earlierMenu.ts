// These are earlier menu readings. They have no place in today's comparisons.
export const EARLIER_PAGE_SIZE = 20;
export const EARLIER_SEARCH_LENGTH = 80;

export type EarlierView = "drinks" | "offers" | "changes";
export type EarlierEdition = { date: string; pdfNote?: string };
export type EarlierChoice = {
  name: string;
  measure: string;
} & (
  | { offer: string; separatePence?: number }
  | { pence: number; guest?: boolean; later?: { date: string; pence: number } }
);
export type EarlierPage = {
  date: string;
  view: EarlierView;
  total: number;
  hasOffers: boolean;
  hasChanges: boolean;
  items: EarlierChoice[];
};
