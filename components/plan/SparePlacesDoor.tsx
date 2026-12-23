"use client";

import type { Route } from "next";
import Link from "next/link";
import { useState } from "react";

import { useMemberPlan } from "@/components/plan/useMemberPlanForShare";
import { canOfferPlaces, sparePlacesPath } from "@/lib/sparePlaces";

/** The host's quiet way from their plan to its spare places. */
export default function SparePlacesDoor({ planId }: { planId: string }) {
  const member = useMemberPlan();
  const [now] = useState(() => Date.now());
  if (member?.role !== "host" || !canOfferPlaces(member.state, now)) return null;
  return <Link<string> className="planCard__spare" href={sparePlacesPath(planId) as Route} prefetch={false}>Offer spare places</Link>;
}
