"use client";

import { useState } from "react";

import type { TableInbox } from "@/components/business/useTableInbox";
import { Button } from "@/components/ui/button";
import { authedActionFetch } from "@/lib/authedFetch";
import { londonClockLabel } from "@/lib/londonHour";
import { discardBody } from "@/lib/responseBody";
import { formatSummonTime } from "@/lib/summonMates";
import { seatsLeft, WALK_IN_STAY, type FloorChange } from "@/lib/tableService";
import type { AreaHold } from "@/lib/tableHolds";
import type { VenueArea } from "@/lib/venueAreas";

export async function changeFloor(venueId: string, floor: FloorChange, refresh: () => void) {
  try {
    const response = await authedActionFetch("/api/table-requests", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ venueId, floor }),
    }, { requiresIdentity: true });
    discardBody(response);
    return response.ok;
  } catch {
    return false;
  } finally {
    refresh();
  }
}

export function AreaChoice({ areas, holds, from, until, size, busy, label, onSelect }: {
  holds: readonly AreaHold[];
  from: number;
  until: number;
  areas: readonly VenueArea[];
  size: number;
  busy: boolean;
  label: string;
  onSelect: (areaId: string) => void;
}) {
  const choices = areas.flatMap(row => {
    const left = row.state === "free" && row.seats ? seatsLeft(row.id, row.seats, from, until, holds) : 0;
    return left >= size ? [{ ...row, left }] : [];
  });
  return choices.length > 0 ? (
    <label className="businessField">
      {label}
      <select value="" disabled={busy} onChange={event => onSelect(event.target.value)}>
        <option value="" disabled>Choose an area</option>
        {choices.map(row => <option key={row.id} value={row.id}>{row.name} · {row.left} free</option>)}
      </select>
    </label>
  ) : <p>No area has room for {size}. Check your areas.</p>;
}

export default function TableService({ venueId, inbox, areas, holds }: {
  holds: readonly AreaHold[];
  venueId: string; inbox: TableInbox; areas: readonly VenueArea[];
}) {
  const floor = !inbox.failed && inbox.data?.status === "ready" ? inbox.data.floor : null;
  const [busy, setBusy] = useState(false);
  const [trouble, setTrouble] = useState(false);
  const [size, setSize] = useState("2");
  const [ticket, setTicket] = useState<string | null>(null);
  // A floor read can prove the write before the phone receives the save response.
  if (ticket && floor?.parties.some(row => row.id === ticket)) setTicket(null);
  if (!floor) return null;
  const canOpen = areas.some(row => (row.seats ?? 0) >= 6);
  const change = async (action: FloorChange) => {
    if (busy) return;
    setBusy(true);
    setTrouble(false);
    if (action.type === "join") setTicket(action.id);
    const saved = await changeFloor(venueId, action, inbox.refresh);
    if (action.type === "join" && saved) setTicket(null);
    setBusy(false);
    setTrouble(action.type !== "join" && !saved);
  };
  const waiting = floor.parties.filter(row => !row.areaId);
  const seated = floor.parties.filter(row => row.areaId);
  return (
    <section className="businessRequests businessHosted" aria-labelledby="business-walk-ins">
      <h2 id="business-walk-ins">Walk-ins</h2>
      <form className="businessWalkIn" onSubmit={event => {
        event.preventDefault();
        void change({ type: "join", id: ticket ?? crypto.randomUUID(), size: Number(size) });
      }}>
        <label className="businessField">People
          <input type="number" inputMode="numeric" min="1" max="20" required value={size} disabled={busy || Boolean(ticket)}
            onChange={event => setSize(event.target.value)} />
        </label>
        <Button shape="pill" type="submit" variant="secondary" disabled={busy}>
          {ticket && !busy ? "Retry this group" : "Add to waiting list"}
        </Button>
        {ticket && !busy ? <>
          <p role="alert">Check the list. We couldn&apos;t confirm this group.</p>
          <button type="button" className="businessLink" onClick={() => setTicket(null)}>Start a new group</button>
        </> : null}
      </form>
      {floor.parties.length > 0 ? (
        <ul>
          {[...waiting, ...seated].map(row => (
            <li key={row.id}>
              <p className="businessWho">
                {row.size === 1 ? "1 person" : `${row.size} people`} · {formatSummonTime(londonClockLabel(new Date(row.joinedAt)))}
                <span> · {row.id.slice(0, 4).toUpperCase()}</span>
              </p>
              <div className="businessAnswer">
                {row.areaId ? <p>Seated in {areas.find(area => area.id === row.areaId)?.name ?? "an area"}</p> :
                  <AreaChoice areas={areas} holds={holds} from={inbox.at} until={inbox.at + WALK_IN_STAY} size={row.size} busy={busy} label="Seat for two hours"
                    onSelect={areaId => void change({ type: "seat", id: row.id, areaId })} />}
                <button type="button" className="businessLink" disabled={busy}
                  onClick={() => void change({ type: "leave", id: row.id, areaId: row.areaId })}>
                  {row.areaId ? "Free seats" : "Remove from list"}
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      <p>{floor.open ? "This pub takes table requests from groups of 6 to 20." :
        canOpen ? "Table requests are off. Groups of 6 to 20 can ask when you turn them on." : "Add an area with at least 6 seats to take table requests."}</p>
      {canOpen || floor.open ? (
        <Button type="button" shape="pill" variant="secondary" disabled={busy}
          onClick={() => void change({ type: floor.open ? "close" : "open", revision: floor.revision })}>
          {floor.open ? "Pause new requests" : "Take table requests"}
        </Button>
      ) : null}
      {trouble ? <p role="alert">That did not save. Check the list and the seats available.</p> : null}
    </section>
  );
}
