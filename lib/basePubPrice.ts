import { freshestCommunityPrice, mapPintOf, type CommunityPrice } from "@/lib/communityPrice";
import type { PintTrustSignalFields } from "@/lib/pintTrust";
import type { EstimatedPriceInput, ListedPriceInput } from "@/lib/priceTier";
import type { PublicPricePresence } from "@/lib/publicPricePresence";

/** The figure a national pub's sheet leads with. `none` leaves the place to the words for what the reads found. */
type BasePubPriceLead =
  | { kind: "logged"; priceGbp: number; report: CommunityPrice | null }
  | { kind: "listed"; listed: ListedPriceInput }
  | { kind: "estimate"; estimate: EstimatedPriceInput }
  | { kind: "none" };

type BasePubPrice = {
  lead: BasePubPriceLead;
  /** What a drinker logged, for the line below the price. Null when the lead is that report. */
  note: CommunityPrice | null;
};

/** The confirmed pint: two matching community reports or a Pint Drop that has earned the map, the newest first. */
function confirmedPint(
  rows: readonly CommunityPrice[],
  drop: Pick<PintTrustSignalFields, "latestContributorPrice" | "latestContributorAt"> | null | undefined,
): Extract<BasePubPriceLead, { kind: "logged" }> | null {
  const row = rows.map((price) => mapPintOf(price, () => false)).find((price) => price !== null) ?? null;
  const dropGbp = drop?.latestContributorPrice ?? null;
  if (dropGbp !== null && (!row || (drop?.latestContributorAt ?? 0) > row.submittedAt)) {
    return { kind: "logged", priceGbp: dropGbp, report: null };
  }
  return row ? { kind: "logged", priceGbp: row.priceGbp, report: row } : null;
}

/**
 * One order for a national pub: a confirmed pint, then a listed one, then an account's report, then the estimate.
 * A report that nobody has confirmed stands below them. It is the price only where every read answered and none of
 * them holds another one, because an unfinished read is not a "no".
 */
export function basePubPrice({ rows = [], drop, listed, listedOnRecord, estimate, presence, readsAnswered }: {
  rows: readonly CommunityPrice[] | undefined;
  drop: Pick<PintTrustSignalFields, "latestContributorPrice" | "latestContributorAt"> | null | undefined;
  listed: ListedPriceInput | null;
  /** The base record says that a listed pint exists, whether or not this sheet has read it. */
  listedOnRecord: boolean;
  estimate: EstimatedPriceInput | null;
  presence: PublicPricePresence | undefined;
  readsAnswered: boolean;
}): BasePubPrice {
  const newest = freshestCommunityPrice(rows);
  // An entry that the server has not answered yet stands aside for the one it covers.
  const answered = rows.flatMap((price) => (price.pending ? price.confirmed ?? [] : price));
  const confirmed = confirmedPint(answered, drop);
  if (confirmed) {
    const isLead = confirmed.report !== null && newest?.drinkCategory === "beer" && newest.priceGbp === confirmed.priceGbp;
    return { lead: confirmed, note: isLead ? null : newest };
  }
  if (listed) return { lead: { kind: "listed", listed }, note: newest };
  if (!readsAnswered || listedOnRecord) return { lead: { kind: "none" }, note: newest };
  const account = answered.find((price) => mapPintOf(price, () => true));
  const report = account ?? (estimate ? null : newest);
  if (report) {
    return { lead: { kind: "logged", priceGbp: report.priceGbp, report }, note: newest === report ? null : newest };
  }
  return estimate && presence === "absent"
    ? { lead: { kind: "estimate", estimate }, note: newest }
    : { lead: { kind: "none" }, note: newest };
}
