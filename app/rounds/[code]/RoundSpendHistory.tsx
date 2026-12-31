import { ReceiptText } from "lucide-react";
import { categoryLabel } from "@/lib/drinks";
import type { RoundSpendDTO } from "@/lib/rounds";
import { formatPrice } from "@/lib/venues";
import { RoundSharePrice, type RoundPriceSharing } from "./RoundSharePrice";
import { personLabel } from "@/lib/handleDisplay";

function roundDateLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "No date";
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

function diaryOnlyCaption(diaryOnly: number): string {
  return diaryOnly === 1
    ? "1 price is not on the pub’s page."
    : `${diaryOnly} prices are not on the pub’s page.`;
}

function supersededCaption(superseded: number): string {
  return superseded === 1
    ? "1 price was replaced by a newer one."
    : `${superseded} prices were replaced by newer ones.`;
}

export function RoundSpendHistory({
  spends, sharing,
}: {
  spends: readonly RoundSpendDTO[];
  sharing?: RoundPriceSharing;
}): React.JSX.Element | null {
  if (spends.length === 0) return null;
  return (
    <section className="roundSpendHistory" aria-label="Rounds so far">
      <h2 className="roundSectionTitle">
        <ReceiptText size={16} aria-hidden="true" /> Rounds so far
      </h2>
      <ol>
        {[...spends].reverse().map((spend) => {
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
                  <span>paid by {personLabel(spend.payerHandle)}</span>
                </div>
                <strong className="roundSpendTotal">
                  {formatPrice(spend.totalPence / 100)}
                </strong>
              </div>
              <p className="roundSpendStamp">
                {roundDateLabel(spend.recordedAt)} · Logged by{" "}
                {personLabel(spend.recordedByHandle)}
              </p>
              {spend.items.length > 0 ? (
                <>
                  <ul className="roundSpendItems">
                    {spend.items.map((item, index) => (
                      <li key={`${spend.id}-${index}`}>
                        <span>
                          {item.drinkName} · {categoryLabel(item.drinkCategory)}
                          {item.promotionStatus === "legacy_unknown"
                            ? " · may be shared"
                            : item.promotionStatus === "superseded"
                              ? " · replaced"
                            : item.promotionStatus === "share_requested"
                              ? ` · Not confirmed as shared (${item.sharedServing})`
                            : item.promotionStatus !== "promoted"
                              ? " · not shared"
                              : ""}
                        </span>
                        <strong>{formatPrice(item.pricePence / 100)}</strong>
                        {item.sharedServing && item.promotionStatus === "promoted" && <small>{item.sharedServing}</small>}
                        {sharing && spend.recordedByHandle === sharing.handle && item.canShare && (item.promotionStatus === "diary_only" || item.promotionStatus === "share_requested") ? (
                          <RoundSharePrice sharing={sharing} spendId={spend.id} lineIndex={index} drink={item.drinkName} />
                        ) : null}
                      </li>
                    ))}
                  </ul>
                  {diaryOnly > 0 ? (
                    <p className="roundPriceTrust">{diaryOnlyCaption(diaryOnly)}</p>
                  ) : null}
                  {legacyUnknown > 0 ? (
                    <p className="roundPriceTrust">
                      {legacyUnknown === 1
                        ? "We can’t tell if 1 older price was shared."
                        : `We can’t tell if ${legacyUnknown} older prices were shared.`}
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
