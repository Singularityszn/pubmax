"use client";

import type { Route } from "next";
import Image from "next/image";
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
import { vibesDay, vibesStartsIn, vibesWhen, type VibesNight } from "@/lib/vibes";
import VibesPoster from "@/components/plan/VibesPoster";
import VibesCover, { useVibesVenue } from "./VibesCover";

export function VibesMates({ handles }: { handles: string[] }) {
  if (!handles.length) return null;
  const names = handles.length > 2 ? `${handles[0]}, ${handles[1]} and ${handles.length - 2} more` : handles.join(" and ");
  return <div className="vibesMates"><span className="vibesFacepile">{handles.slice(0, 3).map((handle) => <HandleAvatar key={handle} handle={handle} size={20} className="vibesMateAvatar" />)}</span><span>{names} {handles.length === 1 ? "is" : "are"} going</span></div>;
}

export default function VibesNightRow({ night, now, mates, onChange, featured, past }: { featured: boolean; past: boolean; night: VibesNight; now: number; mates: Set<string>; onChange: () => void }) {
  const venue = useVibesVenue(featured ? null : night.venueId);
  const closure = past ? null : night.venueClosure ?? crawlMeetingClosure(night.venueId, night.startsAt);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  // A sampled row (VibesNightsWait) has no night behind it, so it links nowhere.
  const sampled = useIsSample();
  const href = night.crewId ? night.invitationId ? crewInvitePath(night.crewId, night.invitationId) : crewPath(night.crewId) : `/plan/${night.id}` as Route;
  const day = vibesDay(night.startsAt, now);
  const startsIn = vibesStartsIn(night.startsAt, now);
  const canReply = !past && (night.status === "invited" || night.status === "maybe")
    && Boolean(night.crewId ? night.invitationId : night.inviteToken);
  const [failedCover, setFailedCover] = useState<string | null>(null);
  const action = { variant: featured ? "primary" : "inverse", shape: "pill", "data-primary-action": featured ? "" : undefined } as const;
  const host = night.host || "your crew";
  const byline = {
    hosting: "You’re hosting",
    going: `Going · Hosted by ${host}`,
    invited: `Invited by ${host}`,
    maybe: `Maybe · Hosted by ${host}`,
  }[night.status];
  const openLabel = past ? "View night" : night.status === "hosting" ? "Manage night" : night.crewId ? "Open crew" : "Open plan";
  const goingMates = night.mates.filter((name) => mates.has(name.replace(/^@/, "").toLowerCase()));

  async function reply(status: "going" | "declined") {
    setBusy(true);
    setMessage("");
    try {
      const url = night.crewId && night.invitationId ? `/api/social/crews/${night.crewId}/invitations/${night.invitationId}`
        : `/api/invite/${encodeURIComponent(night.inviteToken ?? "")}/rsvp`;
      const response = await clearingBell(authedActionFetch(url, { method: night.crewId ? "PATCH" : "POST", headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
        body: JSON.stringify(night.crewId ? { action: status === "going" ? "accept" : "decline" } : { status }),
      }, { requiresIdentity: true }));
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

  return (
    <li className={featured ? "vibesNight vibesNext" : "vibesNight"}>
      {!featured ? <div className="vibesDate"><b>{day.label === "Tonight" ? "Today" : day.label}</b><span>{day.weekday}</span></div> : null}
      <div className="vibesNightRail">
        <article className="vibesNightCard">
          {!featured ? <VibesCover title={night.title} coverUrl={night.coverUrl} venue={venue} status={night.status} />
            : night.coverUrl && failedCover !== night.coverUrl
              ? <Image className="vibesPoster" src={night.coverUrl} alt="" width={720} height={352} unoptimized onError={() => setFailedCover(night.coverUrl)} />
              : <VibesPoster caption={day.weekday.toUpperCase() || "PUB NIGHT"} going={night.status === "going"} />}
          <div className="vibesRowBody">
            <p className="vibesWho">
              {night.host ? <HandleAvatar handle={night.host} size={18} className="vibesHostAvatar" /> : null}
              <span>{featured ? byline : night.status === "hosting" ? "You" : night.host || "Your crew"}</span>
              {startsIn && !past ? <span className="vibesStartsIn">{startsIn}</span> : null}
            </p>
            <h3 className="vibesRowTitle">{sampled ? <span>{night.title}</span> : <Link<string> href={href} prefetch={false}>{night.title}</Link>}</h3>
            <p className="vibesMeta"><Clock size={14} aria-hidden="true" /><time dateTime={night.startsAt}>{vibesWhen(night.startsAt, now)}</time></p>
            {night.venueName ? <p className="vibesMeta"><MapPin size={14} aria-hidden="true" /><span>{closure ? closedPubLine(night.venueName, closure) : `Start: ${night.venueName}`}</span></p> : null}
            <VibesMates handles={goingMates} />
            <div className="vibesNightActions">
              {canReply ? (
                <>
                  <Button {...action} disabled={busy} onClick={() => void reply("going")}>Count me in</Button>
                  <Button variant="ghost" disabled={busy} onClick={() => void reply("declined")}>Can&apos;t go</Button>
                </>
              ) : (
                <>
                  <Button {...action} asChild>
                    {sampled ? <span>{openLabel}</span> : <Link<string> href={href} prefetch={false}>{openLabel}</Link>}
                  </Button>
                  {!past && (night.inviteToken || night.crewId) ? <Button variant="ghost" onClick={() => void invite()}>Invite</Button> : null}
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
