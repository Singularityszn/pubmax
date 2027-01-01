"use client";

import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { useAuth } from "@/components/auth/authContext";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { Button } from "@/components/ui/button";
import { storedBrowserSessionUser } from "@/lib/authClient";
import type { CityId } from "@/lib/cities";
import { arrivedDeviceOwner, captureDeviceAccount, subscribeDeviceIdentity } from "@/lib/deviceAccountIdentity";
import { PLAN_DRAFT_V2_KEY } from "@/lib/planDraftStorage";
import { safeLocalStorage, safeSessionStorage, safeStorageGet } from "@/lib/safeStorage";

export default function ContinuePlan({ cityId }: { cityId: CityId }) {
  const { user } = useAuth();
  const { unresolved, signedIn } = useViewerSession();
  const owner = user?.id ?? null;
  const waiting = unresolved || (signedIn && !owner);
  const [available, setAvailable] = useState<{ cityId: CityId; owner: string | null } | null>(null);

  useEffect(() => {
    let revision = 0;
    let expiry: number | undefined;
    function refresh() {
      const version = ++revision;
      window.clearTimeout(expiry);
      const session = safeSessionStorage();
      const local = safeLocalStorage();
      if (waiting || !session || !local || !safeStorageGet(session, PLAN_DRAFT_V2_KEY)) return setAvailable(null);
      const current = captureDeviceAccount(local, session);
      const ownsDraft = () => current() && arrivedDeviceOwner(local, session, storedBrowserSessionUser(local)) === owner;
      if (!ownsDraft()) return setAvailable(null);
      void import("@/lib/planDraft").then(({ readPlanDraftEnvelope, planDraftCityId }) => {
        if (version !== revision) return;
        const saved = readPlanDraftEnvelope(session);
        if (!ownsDraft() || !saved?.expiresAt || planDraftCityId(saved.draft) !== cityId) return setAvailable(null);
        const { stops, conciergeQuery, explicitNightContext, requestIntake } = saved.draft;
        const answers = requestIntake?.answers;
        const started = stops.some((stop) => stop.venueId) || conciergeQuery.trim() || explicitNightContext?.nightArea
          || answers?.area || answers?.groupSize || answers?.budget || answers?.timeWindow || answers?.accessibilityNeeds.length;
        if (!started) return setAvailable(null);
        setAvailable({ cityId, owner });
        expiry = window.setTimeout(refresh, Date.parse(saved.expiresAt) - Date.now());
      }).catch(() => {
        if (version === revision) setAvailable(null);
      });
    }
    refresh();
    const unsubscribe = subscribeDeviceIdentity(refresh);
    window.addEventListener("pageshow", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      ++revision;
      window.clearTimeout(expiry);
      unsubscribe();
      window.removeEventListener("pageshow", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [cityId, owner, waiting]);

  if (waiting || available?.cityId !== cityId || available.owner !== owner) return null;
  return (
    <Button asChild variant="secondary">
      <Link href="/plan" prefetch={false}>Continue your plan <ArrowRight size={16} aria-hidden="true" /></Link>
    </Button>
  );
}
