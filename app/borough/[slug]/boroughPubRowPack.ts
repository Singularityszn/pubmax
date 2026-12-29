import type { PriceBand } from "@/lib/priceBand";
import type { BoroughPubListRow } from "./boroughPubRows.server";

export type BoroughPubDisplayRow = {
  share?: BoroughPubListRow["share"];
  id: string;
  name: string;
  pintLabel: string | null;
  price: { label: string; variant: "baseline" | "current"; band: PriceBand | null } | null;
  evidence: { drinkLabel: string | null; servingSize: string | null } | null;
};

type PackedBoroughRowTuple = [
  id: string,
  name: string,
  pintLabelIdx: number,
  priceLabel: string | null,
  priceFlags: number,
  drinkLabelIdx: number,
  servingSizeIdx: number,
];

export type PackedBoroughPubRows = {
  shares: readonly NonNullable<BoroughPubListRow["share"]>[];
  t: readonly string[];
  r: readonly PackedBoroughRowTuple[];
};

const BAND_BY_CODE: readonly (PriceBand | null)[] = [null, "cheap", "average", "expensive"];
const CODE_BY_BAND: Record<PriceBand, number> = { cheap: 1, average: 2, expensive: 3 };

/** Lossless compact client transport for BoroughPubList (omits unread evidence metadata and deduplicates repeated labels). */
export function packBoroughPubRows(rows: readonly BoroughPubListRow[]): PackedBoroughPubRows {
  const table: string[] = [];
  const index = new Map<string, number>();
  const intern = (value: string | null | undefined): number => {
    if (value == null) return -1;
    const hit = index.get(value);
    if (hit !== undefined) return hit;
    const next = table.length;
    table.push(value);
    index.set(value, next);
    return next;
  };

  const packed: PackedBoroughRowTuple[] = rows.map((row) => {
    const bandCode = row.price?.band ? CODE_BY_BAND[row.price.band] : 0;
    const variantBit = row.price?.variant === "current" ? 4 : 0;
    const hasEvidenceBit = row.evidence ? 8 : 0;
    return [
      row.id,
      row.name,
      intern(row.pintLabel),
      row.price ? row.price.label : null,
      bandCode | variantBit | hasEvidenceBit,
      intern(row.evidence?.drinkLabel),
      intern(row.evidence?.servingSize),
    ];
  });

  return { t: table, r: packed, shares: rows.flatMap(row => row.share ? [row.share] : []) };
}

export function unpackBoroughPubRows(packed: PackedBoroughPubRows): BoroughPubDisplayRow[] {
  const { t, r, shares } = packed;
  return r.map(([id, name, pintLabelIdx, priceLabel, flags, drinkLabelIdx, servingSizeIdx]) => ({
    id,
    name,
    share: shares.find(share => share.venueId === id),
    pintLabel: pintLabelIdx >= 0 ? (t[pintLabelIdx] ?? null) : null,
    price: priceLabel === null ? null : {
      label: priceLabel,
      variant: (flags & 4) !== 0 ? "current" : "baseline",
      band: BAND_BY_CODE[flags & 3] ?? null,
    },
    evidence: (flags & 8) !== 0 ? {
      drinkLabel: drinkLabelIdx >= 0 ? (t[drinkLabelIdx] ?? null) : null,
      servingSize: servingSizeIdx >= 0 ? (t[servingSizeIdx] ?? null) : null,
    } : null,
  }));
}
