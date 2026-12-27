"use client";

import GuestCode from "@/components/business/GuestCode";
import PubTabs from "@/components/business/PubTabs";
import TableRequests from "@/components/business/TableRequests";
import type { TableInbox } from "@/components/business/useTableInbox";
import type { BusinessPub } from "@/lib/businessPubs";

import "./businessTonight.css";

/** What the bar needs during service: a guest's code, the open tabs, and who has asked for a table. */
export default function BusinessTonight({ pub, inbox, scanned, takesCodes, onPrices }: {
  pub: BusinessPub;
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
      <PubTabs venueId={pub.venueId} onPrices={onPrices} />
      <TableRequests pub={pub} inbox={inbox} />
    </div>
  );
}
