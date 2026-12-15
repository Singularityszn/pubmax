import { pintObservationTime } from "@/lib/comparablePint.mjs";
import { formatObservedDate } from "@/lib/dataFreshnessFormat";

export default function PintDate({ value }: { value?: string | null }) {
  const instant = pintObservationTime(value);
  if (instant === null) return null;
  const date = new Date(instant);
  return <> Listed on <time dateTime={date.toISOString()}>{formatObservedDate(date)}</time>.</>;
}
