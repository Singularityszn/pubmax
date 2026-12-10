"use client";

import type { Route } from "next";
import Link from "next/link";
import { Check, Clock, MapPin } from "lucide-react";
import { useState } from "react";
import HandleAvatar from "@/components/profile/HandleAvatar";
import { Button } from "@/components/ui/button";
import { authedActionFetch } from "@/lib/authedFetch";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { crewInvitePath, crewPath } from "@/lib/socialCrewsUi";
import { vibesDay, vibesStartsIn, vibesWhen } from "@/lib/vibes";
import CrewPastNightSeeAgain from "@/components/social/CrewPastNightSeeAgain";
import type { TonightNight } from "./useVibesNights";
import VibesCover, { useVibesVenue } from "./VibesCover";

export function VibesMates({ handles }: { handles: string[] }) {
  if (!handles.length) return null;
  const names = handles.length > 2 ? `${handles[0]}, ${handles[1]} and ${handles.length - 2} more` : handles.join(" and ");
  return <div className="vibesMates"><span className="vibesFacepile">{handles.slice(0, 3).map((handle) => <HandleAvatar key={handle} handle={handle} size={20} className="vibesMateAvatar" />)}</span><span>{names} {handles.length === 1 ? "is" : "are"} going</span></div>;
}

export default function VibesNightRow({ night, now, mates, onChange }: { night: TonightNight; now: number; mates: Set<string>; onChange: () => void }) {
  const venue = useVibesVenue(night.venueId);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const href = night.crewId ? night.invitationId ? crewInvitePath(night.crewId, night.invitationId) : crewPath(night.crewId) : `/plan/${night.id}` as Route;
  const day = vibesDay(night.startsAt, now);
  const startsIn = vibesStartsIn(night.startsAt, now);
  const canReply = Boolean(night.inviteToken || night.crewId && night.invitationId);
  const goingMates = night.mates.filter((name) => mates.has(name.replace(/^@/, "").toLowerCase()));

  async function reply(status: "going" | "declined") {
    setBusy(true);
    setMessage("");
    try {
      const url = night.crewId && night.invitationId ? `/api/social/crews/${night.crewId}/invitations/${night.invitationId}`
        : `/api/invite/${encodeURIComponent(night.inviteToken ?? "")}/rsvp`;
      const response = await authedActionFetch(url, { method: night.crewId ? "PATCH" : "POST", headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
        body: JSON.stringify(night.crewId ? { action: status === "going" ? "accept" : "decline" } : { status }),
      }, { requiresIdentity: true });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) { setMessage(errorMessageFrom(body, "Couldn’t save your reply. Try again.")); return; }
      onChange();
    } catch { setMessage("Couldn’t save your reply. Try again."); }
    finally { setBusy(false); }
  }

  async function invite() {
    const url = new URL(night.inviteToken ? `/invite/${encodeURIComponent(night.inviteToken)}` : href, window.location.origin).toString();
    try {
      if (navigator.share) await navigator.share({ title: night.title, url });
      else { await navigator.clipboard.writeText(url); setMessage("Invite copied"); }
    } catch (error) { if ((error as { name?: string }).name !== "AbortError") setMessage("Couldn’t share the invite. Open the night to try again."); }
  }

  return <li className="vibesNight">
    <div className="vibesDate"><b>{day.label === "Tonight" ? "Today" : day.label}</b><span>{day.weekday}</span></div>
    <div className="vibesNightRail"><article className="vibesNightCard">
      <VibesCover title={night.title} coverUrl={night.coverUrl} venue={venue} status={night.status} />
      <div className="vibesRowBody">
        <p className="vibesWho"><HandleAvatar handle={night.host || night.title} size={18} className="vibesHostAvatar" /><span>{night.status === "hosting" ? "You" : night.host || "Your crew"}</span>{startsIn ? <span className="vibesStartsIn">{startsIn}</span> : null}</p>
        <h3 className="vibesRowTitle"><Link<string> href={href} prefetch={false}>{night.title}</Link></h3>
        <p className="vibesMeta"><Clock size={14} aria-hidden="true" /><time dateTime={night.startsAt}>{vibesWhen(night.startsAt, now)}</time></p>
        {night.venueName ? <p className="vibesMeta"><MapPin size={14} aria-hidden="true" /><span>Start: {night.venueName}</span></p> : null}
        <VibesMates handles={goingMates} />
        <div className="vibesNightActions">
          {night.status === "hosting" ? <Button variant="inverse" size="sm" asChild><Link<string> href={href} prefetch={false}>Manage</Link></Button>
            : night.status === "going" || !canReply ? <Button variant="inverse" size="sm" asChild><Link<string> href={href} prefetch={false}>{night.status === "going" ? <><Check size={14} aria-hidden="true" />Going</> : "View night"}</Link></Button>
              : <Button variant="inverse" size="sm" disabled={busy} onClick={() => void reply("going")}><Check size={14} aria-hidden="true" />Going</Button>}
          {(night.status === "invited" || night.status === "maybe") && canReply ? <Button variant="secondary" size="sm" disabled={busy} onClick={() => void reply("declined")}>Can&apos;t go</Button>
            : night.inviteToken || night.crewId ? <Button variant="secondary" size="sm" onClick={() => void invite()}>Invite</Button> : null}
        </div>
        {night.canSeeAgain && night.crewId ? <CrewPastNightSeeAgain crewId={night.crewId} /> : null}
        {message ? <p className="vibesNote" role="status">{message}</p> : null}
      </div>
    </article></div>
  </li>;
}
