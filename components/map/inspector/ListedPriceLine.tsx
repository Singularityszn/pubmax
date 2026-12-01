import { formatObservedDate } from "@/lib/dataFreshnessFormat";
import { priceDateWord } from "@/lib/priceDateWord";
import { priceSourceOf } from "@/lib/priceSourceLink";
import type { ListedPriceInput } from "@/lib/priceTier";
import PriceSourceName from "@/components/venue/PriceSourceName";
import styles from "./ListedPriceLine.module.css";

const checkedDateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "Europe/London",
});

/**
 * The line under a published price: the drink it is for, who listed it, the
 * day its source was read, and that it may have changed since. A source read never
 * confirms tonight's price, so the last clause is always said.
 */
export default function ListedPriceLine({ listed, className }: { listed: ListedPriceInput; className?: string }) {
  const drink = listed.drinkLabel?.trim();
  const serving = listed.servingSize?.trim();
  const source = priceSourceOf(listed.publisher, listed.sourceUrl);
  const ms = Date.parse(listed.observedAt);
  const day = Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : null;
  const checked = Date.parse(listed.checkedAt ?? "");
  const citation = (
    <PriceSourceName className={`priceSourceLink ${styles.publisher}`} label={listed.publisher} url={listed.sourceUrl} />
  );
  const item = drink ? <>{serving ? `${drink}, ${serving.toLowerCase()}` : drink} · </> : null;
  if (listed.provenance === "third-party-reported") {
    return (
      <small className={className}>
        {item}Reported price · {citation}
        {day ? <>{source.kind === "refused" ? " " : " · "}Recorded <time dateTime={day}>{formatObservedDate(new Date(`${day}T12:00:00Z`))}</time></> : null}
        {day || source.kind !== "refused" ? "." : ""} May have changed since.
      </small>
    );
  }
  if (listed.provenance === "first-party" && Number.isFinite(checked)) {
    return (
      <small className={className}>
        {item}Menu checked <time dateTime={listed.checkedAt}>{checkedDateFormat.format(checked)}</time> · {citation}
        {source.kind !== "refused" ? "." : ""}
        {" "}May have changed since.
      </small>
    );
  }
  return (
    <small className={className}>
      {item}
      {source.kind === "missing" ? null : "Listed by "}
      {citation}
      {day ? (
        <>
          {source.kind === "refused" ? ` ${priceDateWord("read", true)}` : `, ${priceDateWord("read")}`}{" "}
          <time dateTime={day}>{formatObservedDate(new Date(`${day}T12:00:00Z`))}</time>.
        </>
      ) : (
        `${source.kind === "refused" ? "" : "."} Read date unavailable.`
      )}{" "}
      May have changed since.
    </small>
  );
}
