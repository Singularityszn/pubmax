import { ReceiptText } from "lucide-react";
import { categoryLabel } from "@/lib/drinks";
import { promotedPriceItems, type RoundSpendDTO } from "@/lib/rounds";
import { formatPrice } from "@/lib/venues";
import { RoundSharePrice, type RoundPriceSharing } from "./RoundSharePrice";

function roundDateLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Date not known";
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

function provisionalPriceCaption(logged: number, lines: number): string {
  if (logged === lines) {
    return logged === 1
      ? "This drink price stays provisional until another drinker backs it."
      : "These drink prices stay provisional until another drinker backs them.";
  }
  return logged === 1
    ? "One of these prices stays provisional until another drinker backs it."
    : `${logged} of these prices stay provisional until another drinker backs them.`;
}

function diaryOnlyCaption(diaryOnly: number): string {
  return diaryOnly === 1
    ? "One line stays in this diary and was not shared as a community price."
    : `${diaryOnly} lines stay in this diary and were not shared as community prices.`;
}

function supersededCaption(superseded: number): string {
  return superseded === 1
    ? "A later price from this account replaced one earlier line."
    : `Later prices from this account replaced ${superseded} earlier lines.`;
}

export function RoundSpendHistory({
  spends, sharing,
}: {
  spends: readonly RoundSpendDTO[];
  sharing?: RoundPriceSharing;
}): React.JSX.Element | null {
  if (spends.length === 0) return null;
  return (
    <section className="roundSpendHistory" aria-label="Rounds kept tonight">
      <h2 className="roundSectionTitle">
        <ReceiptText size={16} aria-hidden="true" /> Rounds kept tonight
      </h2>
      <ol>
        {[...spends].reverse().map((spend) => {
          const logged = promotedPriceItems(spend.items);
          const legacyUnknown = spend.items.filter(
            (item) => item.promotionStatus === "legacy_unknown",
          ).length;
          const superseded = spend.items.filter(
            (item) => item.promotionStatus === "superseded",
          ).length;
          const diaryOnly = spend.items.filter((item) => item.promotionStatus === "diary_only").length;
          return (
            <li key={spend.id} className="roundSpendCard">
              <div className="roundSpendSummary">
                <div>
                  <strong>{spend.venueName}</strong>
                  <span>paid by @{spend.payerHandle}</span>
                </div>
                <strong className="roundSpendTotal">
                  {formatPrice(spend.totalPence / 100)}
                </strong>
              </div>
              <p className="roundSpendStamp">
                {roundDateLabel(spend.recordedAt)} · Logged in this Round by @
                {spend.recordedByHandle}
              </p>
              {spend.items.length > 0 ? (
                <>
                  <ul className="roundSpendItems">
                    {spend.items.map((item, index) => (
                      <li key={`${spend.id}-${index}`}>
                        <span>
                          {item.drinkName} · {categoryLabel(item.drinkCategory)}
                          {item.promotionStatus === "legacy_unknown"
                            ? " · sharing status unknown"
                            : item.promotionStatus === "superseded"
                              ? " · superseded by a later price"
                            : item.promotionStatus === "share_requested"
                              ? ` · Sharing unconfirmed (${item.sharedServing})`
                            : item.promotionStatus !== "promoted"
                              ? " · diary only"
                              : ""}
                        </span>
                        <strong>{formatPrice(item.pricePence / 100)}</strong>
                        {item.sharedServing && item.promotionStatus === "promoted" && <small>{item.sharedServing} · Price reported {roundDateLabel(spend.recordedAt)}</small>}
                        {sharing && spend.recordedByHandle === sharing.handle && item.canShare && (item.promotionStatus === "diary_only" || item.promotionStatus === "share_requested") ? (
                          <RoundSharePrice sharing={sharing} spendId={spend.id} lineIndex={index} drink={item.drinkName} />
                        ) : null}
                      </li>
                    ))}
                  </ul>
                  {logged.length > 0 ? (
                    <p className="roundPriceTrust">
                      {provisionalPriceCaption(logged.length, spend.items.length)}
                    </p>
                  ) : null}
                  {diaryOnly > 0 ? (
                    <p className="roundPriceTrust">{diaryOnlyCaption(diaryOnly)}</p>
                  ) : null}
                  {legacyUnknown > 0 ? (
                    <p className="roundPriceTrust">
                      {legacyUnknown === 1
                        ? "Sharing status for one older line is unknown."
                        : `Sharing status for ${legacyUnknown} older lines is unknown.`}
                    </p>
                  ) : null}
                  {superseded > 0 ? (
                    <p className="roundPriceTrust">
                      {supersededCaption(superseded)}
                    </p>
                  ) : null}
                </>
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
