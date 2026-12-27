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
  /** The Pint Drop figures that nobody has confirmed. Null when the lead or the note already gives them. */
  dropNote: readonly number[] | null;
};

type DropPrice = Partial<PintTrustSignalFields>;

/** The confirmed pint: two matching community reports or a Pint Drop that has earned the map, the newest first. */
function confirmedPint(
  rows: readonly CommunityPrice[],
  drop: DropPrice | null | undefined,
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
export function basePubPrice(input: BasePubPriceInput): BasePubPrice {
  const { lead, note } = leadAndNote(input);
  return { lead, ...belowLead(lead, note, input.drop) };
}

/** One sentence below the price: the newer of the report and the Pint Drop. */
function belowLead(
  lead: BasePubPriceLead, note: CommunityPrice | null, drop: DropPrice | null | undefined,
): Pick<BasePubPrice, "note" | "dropNote"> {
  const lone = drop?.provisionalContributorPrice ?? null;
  const figures = drop?.disputedPrices?.prices ?? (lone === null ? [] : [lone]);
  const at = drop?.disputedPrices ? drop.disputedAt : drop?.provisionalContributorAt;
  const shown = figures.length === 1 && lead.kind === "logged" && lead.priceGbp === figures[0];
  if (figures.length === 0 || shown) return { note, dropNote: null };
  // One log can write both records, and only the report has a "Report" button.
  const sameLog = figures.length === 1 && note?.priceGbp === figures[0];
  if (note && (sameLog || note.submittedAt > (at ?? 0))) return { note, dropNote: null };
  return { note: null, dropNote: figures };
}

type BasePubPriceInput = {
  rows: readonly CommunityPrice[] | undefined;
  drop: DropPrice | null | undefined;
  listed: ListedPriceInput | null;
  /** The base record says that a listed pint exists, whether or not this sheet has read it. */
  listedOnRecord: boolean;
  estimate: EstimatedPriceInput | null;
  presence: PublicPricePresence | undefined;
  readsAnswered: boolean;
};

function leadAndNote({ rows = [], drop, listed, listedOnRecord, estimate, presence, readsAnswered }: BasePubPriceInput): Pick<BasePubPrice, "lead" | "note"> {
  // Only a drinker's report goes in the note. The pub's own price is the lead or it is not shown.
  const newest = freshestCommunityPrice(rows.filter((price) => !price.fromPub));
  // An entry that the server has not answered yet stands aside for the one it covers.
  const answered = rows.flatMap((price) => (price.pending ? price.confirmed ?? [] : price));
  const confirmed = confirmedPint(answered, drop);
  if (confirmed) {
    const isLead = confirmed.report !== null && newest?.drinkCategory === "beer" && newest.priceGbp === confirmed.priceGbp;
    return { lead: confirmed, note: isLead ? null : newest };
  }
  if (listed) return { lead: { kind: "listed", listed }, note: newest };
  if (!readsAnswered || listedOnRecord) return { lead: { kind: "none" }, note: newest };
  // A newer report from a signed-out drinker does not take the place of an account's.
  const account = answered.map((price) => mapPintOf(price, () => true)).find((price) => price !== null);
  const report = account ?? (estimate ? null : newest);
  if (report) {
    return { lead: { kind: "logged", priceGbp: report.priceGbp, report }, note: newest === report ? null : newest };
  }
  return estimate && presence === "absent"
    ? { lead: { kind: "estimate", estimate }, note: newest }
    : { lead: { kind: "none" }, note: newest };
}
