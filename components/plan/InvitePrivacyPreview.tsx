"use client";

import { useAuth } from "@/components/auth/AuthProvider";
import { planInviteIsMalformed, usePlanInviteToken } from "@/components/plan/usePlanInviteToken";
import type { InvitePrivacyPreviewDTO } from "@/lib/invitePrivacyPreview";

export default function InvitePrivacyPreview({ planId, preview, allowJoin, hasPageHeading }: {
  planId: string;
  allowJoin: boolean;
  preview: InvitePrivacyPreviewDTO;
  hasPageHeading?: boolean;
}) {
  const { hostName, areaName, startLabel, stopCount, vibeLabel, accessibilitySummary } = preview;
  const { user } = useAuth();
  const invite = usePlanInviteToken(planId, user?.id ?? null);
  const invited = allowJoin && invite !== null && !planInviteIsMalformed(invite);
  const Heading = hasPageHeading ? "h2" : "h1";
  return (
    <section className="invitePreview" aria-labelledby="invite-preview-title">
      <Heading id="invite-preview-title">{hostName} {invited ? "invited you out" : "is planning a night out"}</Heading>
      <p>
        <span className="sr-only">Start time </span>
        {[startLabel, areaName, `${stopCount} ${stopCount === 1 ? "pub" : "pubs"}`, vibeLabel].filter(Boolean).join(" · ")}
      </p>
      {accessibilitySummary ? <p>Accessibility: {accessibilitySummary}</p> : null}
    </section>
  );
}
