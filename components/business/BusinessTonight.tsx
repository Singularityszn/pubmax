"use client";

import ComingTonight from "@/components/business/ComingTonight";
import HostedTables from "@/components/business/HostedTables";
import type { OperatorOuting } from "@/lib/outingTables.server";
import GuestCode from "@/components/business/GuestCode";
import PubTabs from "@/components/business/PubTabs";
import TableRequests, { DidTheyCome, useTableAnswers } from "@/components/business/TableRequests";
import TonightAreas from "@/components/business/TonightAreas";
import { useBusinessRead } from "@/components/business/useBusinessRead";
import type { TableInbox } from "@/components/business/useTableInbox";
import type { BusinessPub } from "@/lib/businessPubs";
import { londonServiceDay } from "@/lib/businessTonight";
import { areaHolds } from "@/lib/tableHolds";
import type { VenueAreasRead } from "@/lib/venueAreas";

import "./businessTonight.css";

const AREAS_REFRESH_MS = 20_000;

/** What the bar needs during service: a guest's code, who is coming, where there is room, and the open tabs. */
export default function BusinessTonight({ pub, shown, inbox, scanned, takesCodes, onPrices }: {
  pub: BusinessPub;
  /** False while another section is open. */
  shown: boolean;
  inbox: TableInbox;
  /** A code a phone camera opened this page with, or nothing. */
  scanned: string;
  takesCodes: boolean;
  /** Opens the Prices section. */
  onPrices: () => void;
}) {
  const answers = useTableAnswers(pub, inbox);
  const areas = useBusinessRead<VenueAreasRead & { hosted?: OperatorOuting[] }>(`/api/business/areas?venueId=${encodeURIComponent(pub.venueId)}`, AREAS_REFRESH_MS);
  const ready = !inbox.failed && inbox.data?.status === "ready";
  const named = ready ? areas.data?.areas ?? [] : [];
  // A hold ends by the clock alone. Each read of the requests works it out again.
  const end = Date.parse(londonServiceDay(inbox.at).end);
  const hosted = areas.data?.hosted ?? [];
  const holds = areaHolds(inbox.requests, inbox.at, end);
  for (const row of hosted) {
    if (row.area && row.from < end && row.until > inbox.at) {
      holds.push({
        requestId: row.id, areaId: row.area, from: row.from, until: row.until,
        name: "Hosted group", partySize: row.size, confirmedOuting: row.status === "accepted",
      });
    }
  }
  holds.sort((a, b) => a.from - b.from);
  return (
    <div className="businessTonight">
      <div>
        {takesCodes ? <GuestCode scanned={scanned} /> : null}
        <DidTheyCome pub={pub} inbox={inbox} answers={answers} areas={named} />
        <ComingTonight venueId={pub.venueId} inbox={inbox} areas={named} />
      </div>
      <div>
        {ready ? <TonightAreas venueId={pub.venueId} read={areas} holds={holds} now={inbox.at} /> :
          <p role="status">{inbox.failed || inbox.data ? "We could not check which areas are held. Try the table requests again." : "Checking area holds…"}</p>}
        {ready && areas.data?.hosted && <HostedTables venueId={pub.venueId} rows={hosted} refresh={areas.refresh} />}
        {(!areas.data?.hosted || !ready || inbox.requests.some(row => !row.due))
          && <TableRequests pub={pub} inbox={inbox} answers={answers} areas={named} />}
        {/* The tabs come last: they show only once their own read answers, and nothing sits under them to move. */}
        <PubTabs venueId={pub.venueId} shown={shown} onPrices={onPrices} />
      </div>
    </div>
  );
}
