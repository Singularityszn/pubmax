"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import ComingTonight from "@/components/business/ComingTonight";
import DayBook, { useDayBook } from "@/components/business/DayBook";
import HostedTables from "@/components/business/HostedTables";
import type { OperatorOuting } from "@/lib/outingTables.server";
import GuestCode from "@/components/business/GuestCode";
import PubTabs, { type TabsHandle } from "@/components/business/PubTabs";
import TableRequests, { DidTheyCome, useTableAnswers } from "@/components/business/TableRequests";
import TableService from "@/components/business/TableService";
import { WALK_IN_STAY } from "@/lib/tableService";
import TonightAreas from "@/components/business/TonightAreas";
import { useBusinessRead } from "@/components/business/useBusinessRead";
import type { TableInbox } from "@/components/business/useTableInbox";
import type { BusinessPub } from "@/lib/businessPubs";
import { londonServiceDay, type TonightRead } from "@/lib/businessTonight";
import type { DayNeed } from "@/lib/dayBook";
import { areaHolds } from "@/lib/tableHolds";
import type { VenueAreasRead } from "@/lib/venueAreas";

import "./businessTonight.css";

const AREAS_REFRESH_MS = 20_000;
const COMING_REFRESH_MS = 60_000;
/** The sections under the tabs wait for each other this long, so they show together and do not push each other down. */
const TOGETHER_MS = 3_000;

/** What the bar needs during service: the open tabs, the day so far, a guest's code, who is coming and where there is room. */
export default function BusinessTonight({ pub, shown, inbox, scanned, takesCodes, codesAnswered, onPrices, onCosts, onStock }: {
  pub: BusinessPub;
  /** False while another section is open. */
  shown: boolean;
  inbox: TableInbox;
  /** A code a phone camera opened this page with, or nothing. */
  scanned: string;
  takesCodes: boolean;
  /** We know whether the pub takes codes, or could not find out. */
  codesAnswered: boolean;
  /** Opens the Prices section. */
  onPrices: () => void;
  /** Opens the costs in the Prices section. */
  onCosts: () => void;
  /** Opens the Stock section at one line, or at what to order. */
  onStock: (lineId: string | null) => void;
}) {
  const day = useDayBook(pub.venueId, shown, inbox.waiting);
  const tabs = useRef<TabsHandle>(null);
  const requestsHeading = useRef<HTMLHeadingElement>(null);
  // Each need goes to the place where the person acts on it.
  const go = (need: DayNeed) => {
    if (need.kind === "stock-below-par") onStock(need.id);
    else if (need.kind === "tabs-left-open") tabs.current?.go(need.id);
    else requestsHeading.current?.focus();
  };
  const areas = useBusinessRead<VenueAreasRead & { hosted?: OperatorOuting[] }>(`/api/business/areas?venueId=${encodeURIComponent(pub.venueId)}`, AREAS_REFRESH_MS);
  const coming = useBusinessRead<TonightRead>(`/api/business/tonight?venueId=${encodeURIComponent(pub.venueId)}`, COMING_REFRESH_MS);
  const [tabsAnswered, setTabsAnswered] = useState(false);
  const onTabs = useCallback(() => setTabsAnswered(true), []);
  // A read that failed has answered too. It never holds back the others.
  const answered = tabsAnswered && codesAnswered && [day, inbox, areas, coming].every((read) => read.at > 0);
  const [late, setLate] = useState(false);
  /** Tabs that come after the rest get a tall place, so they move nothing. It goes when another section opens. */
  const [tallTabs, setTallTabs] = useState(false);
  useEffect(() => {
    if (!shown || answered || late) return;
    const timer = window.setTimeout(() => {
      setLate(true);
      setTallTabs(!tabsAnswered);
    }, TOGETHER_MS);
    return () => window.clearTimeout(timer);
  }, [shown, answered, late, tabsAnswered]);
  useEffect(() => (shown ? () => setTallTabs(false) : undefined), [shown]);
  const ready = !inbox.failed && inbox.data?.status === "ready";
  const named = ready ? areas.data?.areas ?? [] : [];
  // A hold ends by the clock alone. Each read of the requests works it out again.
  const end = Date.parse(londonServiceDay(inbox.at).end);
  const hosted = areas.data?.hosted ?? [];
  const holds = areaHolds(inbox.requests, inbox.at, Infinity);
  for (const row of hosted) {
    if (row.area && row.until > inbox.at) {
      holds.push({
        requestId: row.id, areaId: row.area, from: row.from, until: row.until,
        name: "Hosted group", partySize: row.size, confirmedOuting: row.status === "accepted",
      });
    }
  }
  for (const party of inbox.data?.floor?.parties ?? []) {
    if (!party.areaId || !party.seatedAt) continue;
    const from = Date.parse(party.seatedAt);
    if (from + WALK_IN_STAY > inbox.at) holds.push({ requestId: party.id, areaId: party.areaId, from, until: from + WALK_IN_STAY, name: "Walk-in", partySize: party.size });
  }
  holds.sort((a, b) => a.from - b.from);
  const answers = useTableAnswers(pub, inbox, holds);
  return (
    <div className="businessTonight">
      {/* The tabs are used most, so they come first. Only a code a guest has just shown goes above them. */}
      <div className="businessTonightFirst" data-tall={tallTabs || undefined}>
        {takesCodes && scanned ? <GuestCode scanned={scanned} /> : null}
        <PubTabs venueId={pub.venueId} shown={shown} onPrices={onPrices} onCosts={onCosts} onStock={() => onStock(null)} handle={tabs} onChanged={day.soon} onAnswered={onTabs} />
      </div>
      {answered || late ? (
        <>
          <DayBook read={day} onGo={go} />
          <div>
            {takesCodes && !scanned ? <GuestCode scanned={scanned} /> : null}
            <DidTheyCome pub={pub} inbox={inbox} answers={answers} areas={named} />
            <ComingTonight read={coming} inbox={inbox} areas={named} />
          </div>
          <div>
            {ready ? <TonightAreas venueId={pub.venueId} read={areas} holds={holds.filter(row => row.from < end)} now={inbox.at} /> :
              <p role="status">{inbox.failed || inbox.data ? "We couldn't check which areas are held. Try again." : "Checking area holds…"}</p>}
            <TableService venueId={pub.venueId} inbox={inbox} areas={named} holds={holds} />
            {ready && areas.data?.hosted && <HostedTables venueId={pub.venueId} rows={hosted} refresh={areas.refresh} />}
            <TableRequests pub={pub} inbox={inbox} answers={answers} areas={named} heading={requestsHeading} />
          </div>
        </>
      ) : tabsAnswered ? <p role="status">Loading…</p> : null}
    </div>
  );
}
