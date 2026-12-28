"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { authedActionFetch } from "@/lib/authedFetch";
import type { OperatorOuting } from "@/lib/outingTables.server";
import { discardBody } from "@/lib/responseBody";

const when = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short",
  hour: "numeric", minute: "2-digit" });

function Group({ venueId, row, refresh }: { venueId: string; row: OperatorOuting; refresh: () => void }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const current = row.areas.find(a => a.id === row.area);
  const labels = { sent: "New request", held: "Held, awaiting your reply", accepted: "Confirmed" };
  const label = row.area && (!current || current.free < row.size) ? "Area unavailable" : labels[row.status];

  async function decide(type: string, changes?: { areaId: string; partySize: number }) {
    setSaving(true);
    setError("");
    const hosted = { id: row.id, revision: row.revision, type, ...changes };
    try {
      const response = await authedActionFetch("/api/business/holds", {
        method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ venueId, hosted }),
      }, { requiresIdentity: true });
      discardBody(response);
      if (!response.ok) setError("Check the latest request and available seats.");
    } catch {
      setError("Could not check the reply. Refresh before trying again.");
    } finally {
      setSaving(false);
      refresh();
    }
  }

  return <li>
    <strong>{when.formatRange(row.from, row.until)}</strong>
    <div>
      <strong>{row.size} places{current && " · " + current.name}</strong>
      <p>{label}</p>
    </div>
    <form className="businessAnswer" onSubmit={e => {
      e.preventDefault();
      const data = new FormData(e.currentTarget);
      void decide("hold", { areaId: String(data.get("area")), partySize: Number(data.get("size")) });
    }}>
      <label className="businessField">Area for this group
        <select name="area" required defaultValue={row.area ?? ""} disabled={saving}>
          <option value="">Choose an area</option>
          {row.areas.map(a => <option key={a.id} value={a.id} disabled={a.free < 6}>{a.name} · {a.free} available</option>)}
        </select>
      </label>
      <label className="businessField">Places, including the host
        <input type="number" name="size" required min={6} max={row.capacity} disabled={saving} defaultValue={row.size} />
      </label>
      <Button type="submit" variant="secondary" disabled={saving}>{row.area ? "Change seats" : "Hold seats"}</Button>
      {row.status === "held" && <Button type="button" disabled={saving || !current || current.free < row.size}
        onClick={() => void decide("accepted")}>Confirm table</Button>}
      <Button type="button" variant="ghost" disabled={saving} onClick={() => {
        const cancel = row.status === "accepted";
        if (window.confirm(cancel ? "Cancel the table and release its seats?" : "Decline this request and release any seats?")) {
          void decide(cancel ? "cancelled" : "declined");
        }
      }}>{row.status === "accepted" ? "Cancel table" : "Decline"}</Button>
      {error && <p role="alert">{error}</p>}
    </form>
  </li>;
}

export default function HostedTables({ venueId, rows, refresh }: {
  venueId: string; rows: OperatorOuting[]; refresh: () => void;
}) {
  return <section className="businessRequests businessHosted">
    <h2>Hosted groups</h2>
    <p>{rows.length ? "Holds expire at the start. Confirm each table before then." : "No groups waiting or booked."}</p>
    <ul>{rows.map(row => <Group key={row.id + ":" + row.revision} venueId={venueId} row={row} refresh={refresh} />)}</ul>
  </section>;
}
