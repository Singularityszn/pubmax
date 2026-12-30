"use client";

import { useState } from "react";

import type { BusinessRead } from "@/components/business/useBusinessRead";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { authedActionFetch } from "@/lib/authedFetch";
import { londonClockLabel, londonDayKey } from "@/lib/londonHour";
import { discardBody } from "@/lib/responseBody";
import { formatSummonTime } from "@/lib/summonMates";
import type { AreaHold } from "@/lib/tableHolds";
import {
  VENUE_AREA_LIMIT,
  VENUE_AREA_NAME_MAX,
  VENUE_AREA_SEATS_MAX,
  VENUE_AREA_STATES,
  type VenueArea,
  type VenueAreaState,
  type VenueAreasRead,
} from "@/lib/venueAreas";

const FAILED = "That did not save. Try again.";
const LABELS: Record<VenueAreaState, string> = { free: "Free", held: "Held", full: "Full" };

const londonDate = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Europe/London" });

function since(area: VenueArea, now: number): string {
  const at = new Date(area.stateAt);
  const when = londonDayKey(at.getTime()) === londonDayKey(now) ? formatSummonTime(londonClockLabel(at)) : londonDate.format(at);
  return `${LABELS[area.state]} since ${when}`;
}

const clock = (at: number) => formatSummonTime(londonClockLabel(at));
const group = (hold: AreaHold) => `${hold.name}, ${hold.partySize} people`;

/**
 * The parts of the pub that the pub names. One tap says each is free, held or full. An area kept for a
 * table shows as held for that stay, then goes back to what the pub last said.
 */
export default function TonightAreas({ venueId, read, holds, now }: {
  venueId: string;
  read: BusinessRead<VenueAreasRead>;
  /** Tables the pub keeps an area for, now or later tonight. */
  holds: readonly AreaHold[];
  now: number;
}) {
  const { data, at, failed, refresh, change } = read;
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const areas = data?.areas ?? [];
  const ready = data?.status === "ready";

  async function send(method: "POST" | "PATCH" | "DELETE", body: object): Promise<Response | null> {
    setSaving(true);
    setError(null);
    let response: Response | null = null;
    try {
      response = await authedActionFetch("/api/business/areas", {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ venueId, ...body }),
      }, { requiresIdentity: true });
      // On 409 somebody else at the pub tapped first. The next read shows what they chose.
      if (method === "PATCH" && response.status === 409) {
        discardBody(response);
      } else if (!response.ok) {
        setError(errorMessageFrom(await response.json().catch(() => ({})), FAILED));
      } else if (method === "DELETE") {
        const body = await response.json().catch(() => null) as { removed?: boolean } | null;
        if (!body?.removed) setError("Check for booked tables and walk-ins before you remove an area.");
      } else if (method !== "PATCH") {
        discardBody(response);
      }
    } catch {
      setError(FAILED);
    }
    setSaving(false);
    refresh();
    return response;
  }

  async function set(area: VenueArea, to: VenueAreaState) {
    const response = await send("PATCH", { id: area.id, from: area.state, revision: area.revision, to });
    if (!response?.ok) return;
    const saved = (await response.json().catch(() => null) as { area?: VenueArea } | null)?.area;
    if (saved) change((held) => ({ ...held, areas: held.areas.map((row) => (row.id === saved.id ? saved : row)) }));
  }

  async function add(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const name = String(fields.get("name") ?? "").trim();
    const seats = String(fields.get("seats") ?? "").trim();
    if (areas.some((area) => area.name.toLowerCase() === name.toLowerCase())) return setError(`You have ${name} already.`);
    const response = await send("POST", { name, seats: seats ? Number(seats) : null });
    if (!response?.ok) return;
    form.reset();
    // The form stays for the next area. Without this it goes away after the first one.
    setEditing(true);
  }

  return (
    <section className="businessAreas" aria-labelledby="business-areas">
      <h2 id="business-areas">Areas</h2>
      {data && !ready ? <p>Not ready yet. You’ll name the parts of your pub here soon.</p> : null}
      {!data && !failed ? <p role="status">Loading your areas…</p> : null}
      {failed ? (
        <div className="businessRetry" role="status">
          <p>We could not load your areas just now.</p>
          <Button shape="pill" type="button" variant="secondary" onClick={refresh}>Try again</Button>
        </div>
      ) : null}
      {ready && areas.length === 0 ? <p>Name the parts of your pub, like the snug or the garden. Then say in one tap if each is free, held or full.</p> : null}
      {areas.length > 0 ? (
        <ul>
          {areas.map((area) => {
            const kept = holds.filter((hold) => hold.areaId === area.id);
            const on = kept.filter((hold) => hold.from <= now).sort((a, b) => b.until - a.until)[0];
            const blocked = area.state !== "free" && kept.some((hold) => hold.confirmedOuting && hold.from <= now);
            return (
            <li key={area.id}>
              <p className="businessWho">{area.name}{area.seats ? <span> {area.seats} seats</span> : null}</p>
              <div role="group" aria-label={area.name}>
                {VENUE_AREA_STATES.map((state) => (
                  <Chip key={state} aria-pressed={(on && !blocked ? "held" : area.state) === state}
                    disabled={saving || (blocked ? state !== "free" : Boolean(on))}
                    onClick={() => { if (area.state !== state) void set(area, state); }}>
                    {LABELS[state]}
                  </Chip>
                ))}
              </div>
              <p className="businessAreaSince">{on && !blocked ? `Held for ${group(on)} until ${clock(on.until)}` : since(area, at)}</p>
              {blocked && <p>Choose Free when this area is ready for the booked group.</p>}
              {kept.filter((hold) => blocked || hold !== on).map((hold) => (
                <p key={hold.requestId} className="businessAreaSince">{hold.from <= now ? `Held for ${group(hold)} until ${clock(hold.until)}` : `${group(hold)} from ${clock(hold.from)}`}</p>
              ))}
              {editing ? (
                <button type="button" className="businessLink" aria-label={`Remove ${area.name}`} disabled={saving} onClick={() => void send("DELETE", { id: area.id })}>
                  Remove
                </button>
              ) : null}
            </li>
            );
          })}
        </ul>
      ) : null}
      {!ready ? null : areas.length > 0 && !editing ? (
        <button type="button" className="businessLink" onClick={() => setEditing(true)}>Change your areas</button>
      ) : (
        <>
          {areas.length < VENUE_AREA_LIMIT ? (
            <form onSubmit={(event) => void add(event)}>
              <label className="businessField">
                Area
                <input name="name" required maxLength={VENUE_AREA_NAME_MAX} autoComplete="off" />
              </label>
              <label className="businessField">
                Seats, if you count them
                <input name="seats" type="number" inputMode="numeric" min={1} max={VENUE_AREA_SEATS_MAX} />
              </label>
              <Button shape="pill" type="submit" variant="secondary" size="large" disabled={saving}>Add area</Button>
            </form>
          ) : null}
          {editing ? <button type="button" className="businessLink" onClick={() => setEditing(false)}>Done</button> : null}
        </>
      )}
      {error ? <p role="alert">{error}</p> : null}
    </section>
  );
}
