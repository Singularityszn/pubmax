"use client";

import ComingTonight from "@/components/business/ComingTonight";
import GuestCode from "@/components/business/GuestCode";
import TableRequests, { DidTheyCome, useTableAnswers } from "@/components/business/TableRequests";
import TonightAreas from "@/components/business/TonightAreas";
import type { TableInbox } from "@/components/business/useTableInbox";
import type { BusinessPub } from "@/lib/businessPubs";

import "./businessTonight.css";

/** What the bar needs during service: a guest's code, who is coming, and where there is room. */
export default function BusinessTonight({ pub, inbox, scanned, takesCodes }: {
  pub: BusinessPub;
  inbox: TableInbox;
  /** A code a phone camera opened this page with, or nothing. */
  scanned: string;
  takesCodes: boolean;
}) {
  const answers = useTableAnswers(pub, inbox);
  return (
    <div className="businessTonight">
      <div>
        {takesCodes ? <GuestCode scanned={scanned} /> : null}
        <DidTheyCome pub={pub} inbox={inbox} answers={answers} />
        <ComingTonight venueId={pub.venueId} inbox={inbox} />
      </div>
      <div>
        <TonightAreas venueId={pub.venueId} />
        <TableRequests pub={pub} inbox={inbox} answers={answers} />
      </div>
    </div>
  );
}
