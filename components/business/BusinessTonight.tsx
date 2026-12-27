"use client";

import GuestCode from "@/components/business/GuestCode";
import TableRequests from "@/components/business/TableRequests";
import type { TableInbox } from "@/components/business/useTableInbox";
import type { BusinessPub } from "@/lib/businessPubs";

import "./businessTonight.css";

/** What the bar needs during service: a guest's code, and who has asked for a table. */
export default function BusinessTonight({ pub, inbox, scanned, takesCodes }: {
  pub: BusinessPub;
  inbox: TableInbox;
  /** A code a phone camera opened this page with, or nothing. */
  scanned: string;
  takesCodes: boolean;
}) {
  return (
    <div className="businessTonight">
      {takesCodes ? <GuestCode scanned={scanned} /> : null}
      <TableRequests pub={pub} inbox={inbox} />
    </div>
  );
}
