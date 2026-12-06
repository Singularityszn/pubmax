import { dealEndsCaption, dealWindowUrgency } from "@/lib/dealsHonestyCore";
import { useLiveClock } from "@/lib/useLiveClock";
import type { WhatsOnRow } from "@/lib/whatsOn";
import { laneTimeLabel, WHATS_ON_KIND_META } from "@/lib/whatsOnBadges";

function isTimedDeal(row: WhatsOnRow): boolean {
  return row.kind === "deal" && Boolean(row.startsAt && row.endsAt);
}

export function useTonightListingsClock(
  rows: readonly WhatsOnRow[],
  outEvents: readonly WhatsOnRow[] | undefined,
  renderedAt: number | undefined,
): number | undefined {
  const enabled = renderedAt === undefined
    && (rows.some(isTimedDeal) || Boolean(outEvents?.some(isTimedDeal)));
  const live = useLiveClock(60_000, enabled);
  return enabled && live ? live.getTime() : renderedAt;
}

export default function TonightListingTimes({ row, now }: { row: WhatsOnRow; now?: number }) {
  const when = dealWindowUrgency(row, now)?.label ?? laneTimeLabel(row) ?? WHATS_ON_KIND_META[row.kind].badgeLabel;
  const ends = row.kind === "deal" ? dealEndsCaption(row, now) : null;
  return <>
    {when ? <span className="tonightRowWhen">{when}</span> : null}
    {ends ? <span className="tonightRowEnds">{ends}</span> : null}
  </>;
}
