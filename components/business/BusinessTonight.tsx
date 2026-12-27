"use client";

import GuestCode from "@/components/business/GuestCode";
import PubTabs from "@/components/business/PubTabs";
import TableRequests from "@/components/business/TableRequests";
import type { TableInbox } from "@/components/business/useTableInbox";
import type { BusinessPub } from "@/lib/businessPubs";

import "./businessTonight.css";

/** What the bar needs during service: a guest's code, who has asked for a table, and the open tabs. */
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
  return (
    <div className="businessTonight">
      {takesCodes ? <GuestCode scanned={scanned} /> : null}
      <TableRequests pub={pub} inbox={inbox} />
      {/* The tabs come last: they show only once their own read answers, and nothing sits under them to move. */}
      <PubTabs venueId={pub.venueId} shown={shown} onPrices={onPrices} />
    </div>
  );
}
