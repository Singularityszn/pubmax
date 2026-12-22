import { formatDistance } from "@/lib/formatDistance";
import { haversineKm } from "@/lib/haversine";

const POUR_PREVIEW_SIZE = 4;

export type PourLaneId = "beer" | "wine" | "cocktail" | "af" | "coffee";

type PourGlassKind = "pint" | "wine" | "collins" | "tulip" | "cup";

export type PourDrinkRow = {
  id: string;
  venueId: string;
  pricePence: number;
  drink: string;
  pub: string;
  borough: string;
  point?: [lng: number, lat: number];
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

export function straightLineForStops(stops: readonly PourDrinkRow[]): string | null {
  if (stops.length < 2) return null;
  let metres = 0;
  for (let index = 1; index < stops.length; index++) {
    const from = stops[index - 1]?.point;
    const to = stops[index]?.point;
    if (!from || !to) return null;
    metres += haversineKm(from, to) * 1000;
  }
  if (!Number.isFinite(metres)) return null;
  return formatDistance(metres, {
    roundToMetres: 10,
    metres: (m) => m < 10 ? "<10 m" : `${m} m`,
    kilometres: (km) => `${km.toFixed(1)} km`,
  });
}

export type PourLane = {
  id: PourLaneId;
  label: string;
  one: string;
  noun: string;
  defaultMaxPence: number;
  glass: PourGlassKind;
  liquidTop: string;
  liquidBottom: string;
  headColor: string;
  hasFoam: boolean;
  hasBubbles: boolean;
  priceHistogram: Readonly<Record<number, number>>;
  rows: readonly PourDrinkRow[];
  boroughMinPence: Readonly<Record<string, number>>;
};

export type BoroughTile = {
  name: string;
  code: string;
  col: number;
  row: number;
};

export const POUR_LANES: readonly PourLane[] = [
  {
    id: "beer",
    label: "Pints",
    one: "a pint",
    noun: "pint",
    defaultMaxPence: 800,
    glass: "pint",
    liquidTop: "#099983",
    liquidBottom: "#065c4f",
    headColor: "#ffffff",
    hasFoam: true,
    hasBubbles: true,
    priceHistogram: {},
    rows: [],
    boroughMinPence: {},
  },
  {
    id: "wine",
    label: "Wine",
    one: "a glass of wine",
    noun: "glass of wine",
    defaultMaxPence: 900,
    glass: "wine",
    liquidTop: "#ec5677",
    liquidBottom: "#9e2444",
    headColor: "#ffffff",
    hasFoam: false,
    hasBubbles: false,
    priceHistogram: {},
    rows: [],
    boroughMinPence: {},
  },
  {
    id: "cocktail",
    label: "Cocktails",
    one: "a cocktail",
    noun: "cocktail",
    defaultMaxPence: 1200,
    glass: "collins",
    liquidTop: "#27b49b",
    liquidBottom: "#078673",
    headColor: "#ffffff",
    hasFoam: false,
    hasBubbles: true,
    priceHistogram: {},
    rows: [],
    boroughMinPence: {},
  },
  {
    id: "af",
    label: "Alcohol-free",
    one: "an alcohol-free drink",
    noun: "alcohol-free drink",
    defaultMaxPence: 1000,
    glass: "tulip",
    liquidTop: "#f3718f",
    liquidBottom: "#cc3d61",
    headColor: "#ffffff",
    hasFoam: true,
    hasBubbles: true,
    priceHistogram: {},
    rows: [],
    boroughMinPence: {},
  },
  {
    id: "coffee",
    label: "Coffee",
    one: "a flat white",
    noun: "flat white",
    defaultMaxPence: 500,
    glass: "cup",
    liquidTop: "#6b4a33",
    liquidBottom: "#2a1b12",
    headColor: "#f0dccb",
    hasFoam: true,
    hasBubbles: false,
    priceHistogram: {},
    rows: [],
    boroughMinPence: {},
  },
];

export const LONDON_BOROUGH_TILES: readonly BoroughTile[] = [
  { name: "Enfield", code: "ENF", col: 3, row: 0 },
  { name: "Harrow", code: "HRW", col: 1, row: 1 },
  { name: "Barnet", code: "BRN", col: 2, row: 1 },
  { name: "Haringey", code: "HGY", col: 3, row: 1 },
  { name: "Waltham Forest", code: "WFR", col: 4, row: 1 },
  { name: "Hillingdon", code: "HDN", col: 0, row: 2 },
  { name: "Brent", code: "BRT", col: 1, row: 2 },
  { name: "Camden", code: "CMD", col: 2, row: 2 },
  { name: "Islington", code: "ISL", col: 3, row: 2 },
  { name: "Hackney", code: "HCK", col: 4, row: 2 },
  { name: "Redbridge", code: "RDB", col: 5, row: 2 },
  { name: "Havering", code: "HAV", col: 6, row: 2 },
  { name: "Ealing", code: "EAL", col: 0, row: 3 },
  { name: "Kensington and Chelsea", code: "KNS", col: 1, row: 3 },
  { name: "Westminster", code: "WSM", col: 2, row: 3 },
  { name: "City of London", code: "CTY", col: 3, row: 3 },
  { name: "Tower Hamlets", code: "TWH", col: 4, row: 3 },
  { name: "Newham", code: "NWM", col: 5, row: 3 },
  { name: "Barking and Dagenham", code: "BKD", col: 6, row: 3 },
  { name: "Hounslow", code: "HNS", col: 0, row: 4 },
  { name: "Hammersmith and Fulham", code: "HMS", col: 1, row: 4 },
  { name: "Wandsworth", code: "WND", col: 2, row: 4 },
  { name: "Lambeth", code: "LAM", col: 3, row: 4 },
  { name: "Southwark", code: "SWK", col: 4, row: 4 },
  { name: "Lewisham", code: "LSH", col: 5, row: 4 },
  { name: "Greenwich", code: "GRN", col: 6, row: 4 },
  { name: "Bexley", code: "BXL", col: 7, row: 4 },
  { name: "Richmond upon Thames", code: "RCH", col: 0, row: 5 },
  { name: "Kingston upon Thames", code: "KNG", col: 1, row: 5 },
  { name: "Merton", code: "MRT", col: 2, row: 5 },
  { name: "Croydon", code: "CRY", col: 3, row: 5 },
  { name: "Bromley", code: "BRM", col: 4, row: 5 },
  { name: "Sutton", code: "STN", col: 2, row: 6 },
];

export const POUR_MIN_PENCE = 200;

export function snapPourBudget(pence: number): number {
  return Math.round(pence / 10) * 10;
}

export function countPourPubs(histogram: Readonly<Record<number, number>>, budgetPence: number): number {
  return Object.entries(histogram).reduce((count, [price, pubs]) =>
    Number(price) <= budgetPence ? count + pubs : count, 0);
}
