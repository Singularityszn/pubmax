"use client";

import type { Route } from "next";
import { useRouter } from "next/navigation";
import { useCallback } from "react";

import PendingLink, { type PendingLinkProps } from "@/components/nav/PendingLink";
import { useIdleTabWarm } from "@/components/nav/useIdleTabWarm";
import { loadPlanComposer } from "@/components/plan/loadPlanComposer";
import { mapPanelWarmup, shouldWarmMapIntent, warmNavRoute } from "@/lib/mapWarmup";

function warmForm() {
  if (shouldWarmMapIntent(window.navigator)) void loadPlanComposer().catch(() => {});
}

/**
 * A page's main link into Plan. The form's code starts to download when a pointer, a touch or the
 * keyboard reaches the link. Once the page has gone quiet, the Plan route is fetched too. The quiet
 * warm skips Save-Data, 3G and slower, and a hidden tab.
 */
export default function PlanDoorLink({ href, ...props }: Omit<PendingLinkProps, "href"> & { href: Route }) {
  const router = useRouter();
  const warm = useCallback(() => {
    if (mapPanelWarmup(window.navigator) !== "parallel") return;
    warmNavRoute<string>(router, href);
    warmForm();
  }, [href, router]);
  useIdleTabWarm(true, warm);
  // Intent warms the code only. A route fetch that starts at the tap makes the tap wait for it.
  return <PendingLink href={href} onPointerEnter={warmForm} onPointerDown={warmForm} onFocus={warmForm} onTouchStart={warmForm} {...props} />;
}
