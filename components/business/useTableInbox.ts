"use client";

import { useEffect } from "react";

import { useBusinessRead, type BusinessRead } from "@/components/business/useBusinessRead";
import { londonDayKey } from "@/lib/londonHour";
import type { TableFloor } from "@/lib/tableService";
import type { OperatorTableRequest } from "@/lib/tableRequests";

const REFRESH_MS = 20_000;

const londonClock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Europe/London" });

type Inbox = { floor?: TableFloor | null; status: "ready" | "degraded"; requests: OperatorTableRequest[] };
export type DueTableRequest = OperatorTableRequest & { due: boolean };
export type TableInbox = BusinessRead<Inbox> & {
  /** Soonest first. Due once its time has come. */
  requests: DueTableRequest[];
  /** Requests still to come that the pub has not answered. */
  waiting: number;
};

/** A pub's table requests, read again every few seconds whichever section is open. */
export function useTableInbox(venueId: string): TableInbox {
  const read = useBusinessRead<Inbox>(`/api/table-requests?venueId=${encodeURIComponent(venueId)}`, REFRESH_MS, true);
  const now = `${londonDayKey(read.at)} ${londonClock.format(read.at)}`;
  const requests = (read.data?.requests ?? [])
    .map((request) => ({ ...request, due: `${request.date} ${request.time}` <= now }))
    .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
  const waiting = requests.filter((request) => !request.due && request.outcome === null).length;
  // The tab shows this count, and the desktop app reads it to give an alert (desktop/src/main.rs).
  useEffect(() => {
    const plain = document.title;
    if (waiting > 0) document.title = `(${waiting}) ${plain}`;
    return () => { document.title = plain; };
  }, [waiting]);
  return { ...read, requests, waiting };
}
