const POUR_PREVIEW_SIZE = 4;

export type PourLaneId = "beer" | "guinness" | "cider" | "wine" | "prosecco" | "cocktail" | "gin" | "af" | "soft" | "coffee";

export type PourDrinkRow = {
  id: string;
  venueId: string;
  pricePence: number;
  drink: string;
  pub: string;
  borough: string;
};

/**
 * The rows the panel shows for a budget: the cheapest first, then pubs and drinks not yet shown.
 * `rows` is in price order. A chain's branches stay separate pubs; only this short list varies the name.
 */
export function pickPourPreview<Row extends Pick<PourDrinkRow, "pub" | "drink">>(rows: readonly Row[]): Row[] {
  const picked = new Set<Row>();
  // A label can end with its serving or diet mark ("Flat White, Cup", "Flat White (V)"). The drink is the part before it.
  const key = (row: Row, field: "pub" | "drink") => row[field].split(/,|\s\((?:v|ve|vg)\)/i)[0]!.trim().toLowerCase();
  const isNew = (row: Row, field: "pub" | "drink") => ![...picked].some((shown) => key(shown, field) === key(row, field));
  const take = (wanted: (row: Row) => boolean) => {
    for (const row of rows) {
      if (picked.size === POUR_PREVIEW_SIZE) return;
      if (!picked.has(row) && wanted(row)) picked.add(row);
    }
  };
  take((row) => isNew(row, "pub") && isNew(row, "drink"));
  take((row) => isNew(row, "pub"));
  take(() => true);
  return rows.filter((row) => picked.has(row));
}

export type PourLane = {
  id: PourLaneId;
  label: string;
  one: string;
  noun: string;
  defaultMaxPence: number;
  priceHistogram: Readonly<Record<number, number>>;
  rows: readonly PourDrinkRow[];
};

const NO_PRICES = { priceHistogram: {}, rows: [] } as const;

export const POUR_LANES: readonly PourLane[] = [
  { id: "beer", label: "Pints", one: "a pint", noun: "pint", defaultMaxPence: 800, ...NO_PRICES },
  { id: "guinness", label: "Guinness", one: "a pint of Guinness", noun: "pint of Guinness", defaultMaxPence: 800, ...NO_PRICES },
  { id: "cider", label: "Cider", one: "a pint of cider", noun: "pint of cider", defaultMaxPence: 800, ...NO_PRICES },
  { id: "wine", label: "Wine", one: "a glass of wine", noun: "glass of wine", defaultMaxPence: 900, ...NO_PRICES },
  { id: "prosecco", label: "Prosecco", one: "a glass of prosecco", noun: "glass of prosecco", defaultMaxPence: 1000, ...NO_PRICES },
  { id: "cocktail", label: "Cocktails", one: "a cocktail", noun: "cocktail", defaultMaxPence: 1200, ...NO_PRICES },
  { id: "gin", label: "Gin", one: "a single gin", noun: "single gin", defaultMaxPence: 800, ...NO_PRICES },
  { id: "af", label: "Alcohol-free", one: "an alcohol-free drink", noun: "alcohol-free drink", defaultMaxPence: 1000, ...NO_PRICES },
  { id: "soft", label: "Soft drinks", one: "a soft drink", noun: "soft drink", defaultMaxPence: 500, ...NO_PRICES },
  { id: "coffee", label: "Coffee", one: "a flat white", noun: "flat white", defaultMaxPence: 500, ...NO_PRICES },
];

export const LONDON_BOROUGHS: readonly string[] = [
  "Enfield",
  "Harrow",
  "Barnet",
  "Haringey",
  "Waltham Forest",
  "Hillingdon",
  "Brent",
  "Camden",
  "Islington",
  "Hackney",
  "Redbridge",
  "Havering",
  "Ealing",
  "Kensington and Chelsea",
  "Westminster",
  "City of London",
  "Tower Hamlets",
  "Newham",
  "Barking and Dagenham",
  "Hounslow",
  "Hammersmith and Fulham",
  "Wandsworth",
  "Lambeth",
  "Southwark",
  "Lewisham",
  "Greenwich",
  "Bexley",
  "Richmond upon Thames",
  "Kingston upon Thames",
  "Merton",
  "Croydon",
  "Bromley",
  "Sutton",
];

export const POUR_MIN_PENCE = 200;

export function snapPourBudget(pence: number): number {
  return Math.round(pence / 10) * 10;
}

export function countPourPubs(histogram: Readonly<Record<number, number>>, budgetPence: number): number {
  return Object.entries(histogram).reduce((count, [price, pubs]) =>
    Number(price) <= budgetPence ? count + pubs : count, 0);
}
