"use client";

import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { useAuth } from "@/components/auth/authContext";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { Button } from "@/components/ui/button";
import type { CityId } from "@/lib/cities";
import { captureDeviceAccount, deviceAccountOwner, subscribeDeviceIdentity } from "@/lib/deviceAccountIdentity";
import { PLAN_DRAFT_V2_KEY } from "@/lib/planDraftStorage";
import { safeLocalStorage, safeSessionStorage, safeStorageGet } from "@/lib/safeStorage";

import "./continuePlan.css";

export default function ContinuePlan({ cityId, hidden }: { cityId: CityId; hidden: boolean }) {
  const { user } = useAuth();
  const { unresolved } = useViewerSession();
  const owner = user?.id ?? null;
  const [available, setAvailable] = useState<{ cityId: CityId; owner: string | null } | null>(null);

  useEffect(() => {
    let revision = 0;
    let expiry: number | undefined;
    function refresh() {
      const version = ++revision;
      window.clearTimeout(expiry);
      setAvailable(null);
      if (unresolved) return;
      const session = safeSessionStorage();
      const local = safeLocalStorage();
      if (!session || !local || !safeStorageGet(session, PLAN_DRAFT_V2_KEY)) return;
      const current = captureDeviceAccount(local, session);
      if (deviceAccountOwner(local) !== owner || !current()) return;
      // Leave the planner parser off the first map load for readers without a draft.
      void import("@/lib/planDraft").then(({ readPlanDraftEnvelope, planDraftCityId }) => {
        if (version !== revision || !current()) return;
        const saved = readPlanDraftEnvelope(session);
        if (!saved?.expiresAt || planDraftCityId(saved.draft) !== cityId) return;
        if (!saved.draft.stops.some((stop) => stop.venueId) && !saved.draft.conciergeQuery.trim()) return;
        setAvailable({ cityId, owner });
        expiry = window.setTimeout(refresh, Date.parse(saved.expiresAt) - Date.now());
      }).catch(() => { /* The normal Plan entry remains available offline. */ });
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
  }, [cityId, owner, unresolved]);

  if (hidden || unresolved || available?.cityId !== cityId || available.owner !== owner) return null;
  return (
    <div className="continuePlan">
      <Button asChild shape="pill" variant="secondary">
        <Link href="/plan" prefetch={false}>Continue your Plan <ArrowRight size={16} aria-hidden="true" /></Link>
      </Button>
    </div>
  );
}
