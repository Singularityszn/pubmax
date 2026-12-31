"use client";

import type { Route } from "next";
import Link from "next/link";
import { Clock, MapPin } from "lucide-react";
import { useState } from "react";
import HandleAvatar from "@/components/profile/HandleAvatar";
import { Button } from "@/components/ui/button";
import { useIsSample } from "@/components/ui/sample-skeleton-context";
import { authedActionFetch } from "@/lib/authedFetch";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { crawlMeetingClosure } from "@/lib/crawlMeetingPlace";
import { clearingBell } from "@/lib/notificationBellRead";
import { closedPubLine } from "@/lib/verifiedClosedPubs";
import { crewInvitePath, crewPath } from "@/lib/socialCrewsUi";
import { nativePlatform } from "@/lib/nativePlatform";
import { venueDirectionsUrl } from "@/lib/venueJourney";
import { NIGHT_MODE_HASH } from "@/lib/nightCrawl";
import { liveVibesNight, vibesDay, vibesStartsIn, vibesWhen, type VibesNight } from "@/lib/vibes";
import VibesCover, { useVibesVenue } from "./VibesCover";

export function VibesMates({ handles }: { handles: string[] }) {
  if (!handles.length) return null;
  const names = handles.length > 2 ? `${handles[0]}, ${handles[1]} and ${handles.length - 2} more` : handles.join(" and ");
  return <div className="vibesMates"><span className="vibesFacepile">{handles.slice(0, 3).map((handle) => <HandleAvatar key={handle} handle={handle} size={20} className="vibesMateAvatar" />)}</span><span>{names} {handles.length === 1 ? "is" : "are"} going</span></div>;
}

function nightHref({ id, crewId, invitationId }: VibesNight) {
  if (!crewId) return `/plan/${id}` as Route;
  return invitationId ? crewInvitePath(crewId, invitationId) : crewPath(crewId);
}

export function hasInvitation({ status, crewId, invitationId, inviteToken }: VibesNight) {
  return (status === "invited" || status === "maybe") && Boolean(crewId ? invitationId : inviteToken);
}

function LiveNightActions({ stop, href, featured }: { stop: VibesNight["nextStop"]; href: Route; featured: boolean }) {
  const venue = useVibesVenue(stop?.venueId ?? null);
  const destination = venue && Number.isFinite(venue.latitude) && Number.isFinite(venue.longitude)
    ? { lat: venue.latitude, lng: venue.longitude } : null;
  return <>
    {destination && <Button variant={featured ? "primary" : "secondary"} shape="pill" asChild>
      <a href={venueDirectionsUrl(destination, null, { mode: "walking", platform: nativePlatform() })}
        target="_blank" rel="noopener noreferrer">Get directions</a>
    </Button>}
    <Button variant={destination ? "ghost" : featured ? "primary" : "secondary"} shape="pill" asChild>
      <Link<string> href={href} prefetch={false}>Open Night Mode</Link>
    </Button>
  </>;
}

export default function VibesNightRow({ night, now, mates, onChange, completed, lastSuccess, featured, past }: {
  featured: boolean; past: boolean; night: VibesNight; now: number; mates: Set<string>; onChange: () => number;
  completed: number; lastSuccess: number;
}) {
  const closure = past ? null : night.venueClosure ?? crawlMeetingClosure(night.venueId, night.startsAt);
  const venueId = closure || night.coverUrl ? null : night.venueId;
  const venue = useVibesVenue(featured ? null : venueId);
  const [sending, setSending] = useState(false);
  const [saved, setSaved] = useState<{ id: string; status: "going" | "declined"; attempt: number } | null>(null);
  const pending = saved?.id === night.id && saved.attempt > lastSuccess ? saved : null;
  const busy = sending || (pending?.attempt ?? 0) > completed;
  const [message, setMessage] = useState("");
  // A sampled row (VibesNightsWait) has no night behind it, so it links nowhere.
  const sampled = useIsSample();
  const live = !past && liveVibesNight(night, now);
  const recap = past && !night.crewId && night.destination === "recap";
  const href = live ? `/plan/${night.id}${NIGHT_MODE_HASH}` as Route
    : recap ? `/plan/${night.id}/recap` as Route : nightHref(night);
  const day = vibesDay(night.startsAt, now);
  const startsIn = vibesStartsIn(night.startsAt, now);
  const canReply = !past && !live && hasInvitation(night);
  const action = { variant: featured && !sampled ? "primary" : "secondary", shape: "pill" } as const;
  const host = night.host || "your group";
  const byline = {
    hosting: "You’re hosting",
    going: `Going · Hosted by ${host}`,
    declined: "Can’t go",
    invited: `Invited by ${host}`,
    maybe: `Maybe · Hosted by ${host}`,
  }[pending?.status ?? night.status];
  const openLabel = recap ? "See recap" : past ? "View night" : night.status === "hosting" ? "Manage night" : night.crewId ? "Open group" : "Open plan";
  const goingMates = night.mates.filter((name) => mates.has(name.replace(/^@/, "").toLowerCase()));

  async function reply(status: "going" | "declined") {
    if (busy) return;
    setSending(true);
    setMessage("");
    try {
      const url = night.crewId && night.invitationId ? `/api/social/crews/${night.crewId}/invitations/${night.invitationId}`
        : `/api/invite/${encodeURIComponent(night.inviteToken ?? "")}/rsvp`;
      const response = await clearingBell(authedActionFetch(url, { method: night.crewId ? "PATCH" : "POST", headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
        body: JSON.stringify(night.crewId ? { action: status === "going" ? "accept" : "decline" } : { status }),
      }, { requiresIdentity: true }));
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) { setMessage(errorMessageFrom(body, "Couldn’t save your reply. Try again.")); return; }
      setSaved({ id: night.id, status, attempt: onChange() });
    } catch { setMessage("Couldn’t save your reply. Try again."); }
    finally { setSending(false); }
  }

  async function invite() {
    const url = new URL(night.inviteToken ? `/invite/${encodeURIComponent(night.inviteToken)}` : href, window.location.origin).toString();
    try {
      if (navigator.share) await navigator.share({ title: night.title, url });
      else { await navigator.clipboard.writeText(url); setMessage("Invite copied"); }
    } catch (error) { if ((error as { name?: string }).name !== "AbortError") setMessage("Couldn’t share the invite. Try again."); }
  }

  return (
    <li className={featured ? "vibesNight vibesNext" : "vibesNight"}>
      {!featured ? <div className="vibesDate"><b>{day.label === "Tonight" ? "Today" : day.label}</b><span>{day.weekday}</span></div> : null}
      <div className="vibesNightRail">
        <article className="vibesNightCard">
          <VibesCover title={night.title} venueId={venueId} coverUrl={night.coverUrl} venue={venue} featured={featured} />
          <div className="vibesRowBody">
            <p className="vibesWho">
              {night.host ? <HandleAvatar handle={night.host} size={18} className="vibesHostAvatar" /> : null}
              <span aria-live="polite">{byline}</span>
              {startsIn && !past ? <span className="vibesStartsIn">{startsIn}</span> : null}
            </p>
            <h3 className="vibesRowTitle">{sampled ? <span>{night.title}</span> : <Link<string> href={href} prefetch={false}>{night.title}</Link>}</h3>
            {live && night.nextStop ? <p className="vibesMeta"><MapPin size={14} aria-hidden="true" />
              <span>Next stop · {night.nextStop.venueName}</span>
            </p> : <p className="vibesMeta"><Clock size={14} aria-hidden="true" /><time dateTime={night.startsAt}>{vibesWhen(night.startsAt, now)}</time></p>}
            {!live && night.venueName ? <p className="vibesMeta"><MapPin size={14} aria-hidden="true" /><span>{closure ? closedPubLine(night.venueName, closure) : `Start: ${night.venueName}`}</span></p> : null}
            <VibesMates handles={goingMates} />
            <div className="vibesNightActions">
              {live && !sampled ? <LiveNightActions stop={night.nextStop} href={href} featured={featured} /> : canReply ? (
                <>
                  <Button {...action} disabled={busy} onClick={() => void reply("going")}>Going</Button>
                  <Button variant="ghost" disabled={busy} onClick={() => void reply("declined")}>Can&apos;t go</Button>
                </>
              ) : (
                <>
                  <Button {...action} asChild>
                    {sampled ? <span>{openLabel}</span> : <Link<string> href={href} prefetch={false}>{openLabel}</Link>}
                  </Button>
                  {!past && !live && (night.inviteToken || night.crewId) ? <Button variant="ghost" onClick={() => void invite()}>Invite</Button> : null}
                </>
              )}
            </div>
            {message ? <p className="vibesNote" role="status">{message}</p> : null}
          </div>
        </article>
      </div>
    </li>
  );
}
