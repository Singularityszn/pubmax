"use client";

import type { MouseEvent } from "react";

import type { InvitePrivacyPreviewDTO } from "@/lib/invitePrivacyPreview";

/** Moves to the crew block without touching the address, whose #invite= is the way in. */
export function showPlanCrew(event: MouseEvent) {
  event.preventDefault();
  const crew = document.getElementById("crew");
  const heading = document.getElementById("plan-crew-title");
  if (!crew || !heading) return;
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
  crew.scrollIntoView({ block: "start" });
}

/**
 * Pre-acceptance plan privacy preview (Wayfinder 4.2).
 *
 * Shown to any viewer who does not yet hold a member capability for this plan.
 * Contains NO venue names or ids -- the route stop list and mini-map are
 * withheld until the viewer joins the crew.
 */
export default function InvitePrivacyPreview({ preview }: { preview: InvitePrivacyPreviewDTO }) {
  const { hostName, areaName, startLabel, stopCount, vibeLabel, accessibilitySummary } = preview;

  return (
    <div className="invitePreview" aria-labelledby="invite-preview-title">
      <p className="planPage__eyebrow">You&rsquo;ve been invited</p>
      <h2 id="invite-preview-title">
        {hostName} is planning a night out
      </h2>

      <dl className="invitePreview__details">
        <div className="invitePreview__detail">
          <dt>Start time</dt>
          <dd>{startLabel}</dd>
        </div>
        {areaName ? (
          <div className="invitePreview__detail">
            <dt>Area</dt>
            <dd>{areaName}</dd>
          </div>
        ) : null}
        <div className="invitePreview__detail">
          <dt>Stops</dt>
          <dd>{stopCount} {stopCount === 1 ? "pub" : "pubs"}</dd>
        </div>
        {vibeLabel ? (
          <div className="invitePreview__detail">
            <dt>Vibe</dt>
            <dd>{vibeLabel}</dd>
          </div>
        ) : null}
        {accessibilitySummary ? (
          <div className="invitePreview__detail">
            <dt>Accessibility</dt>
            <dd>{accessibilitySummary}</dd>
          </div>
        ) : null}
      </dl>

      <p className="invitePreview__hint">
        You&apos;ll see the full route once you join the crew. You&apos;ll need an account to join.
      </p>

      <a
        href="#plan-crew-title"
        className="invitePreview__join"
        onClick={showPlanCrew}
      >
        Join the crew to see the route
      </a>
    </div>
  );
}
