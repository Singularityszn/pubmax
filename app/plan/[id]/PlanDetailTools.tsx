"use client";

import dynamic from "next/dynamic";

export const CompletedPlanUsualLot = dynamic(() => import("@/components/plan/CompletedPlanUsualLot"));
export const NightCrawlMode = dynamic(() => import("@/components/plan/NightCrawlMode"));
export const PlanCard = dynamic(() => import("@/components/plan/PlanCard"));
export const PlanCrew = dynamic(() => import("@/components/plan/PlanCrew"));
export const PlanInviteNextStep = dynamic(() => import("@/components/plan/PlanInviteNextStep"));
export const PlanNightReceipt = dynamic(() => import("@/components/plan/PlanNightReceipt"));
export const PlanShortlistHost = dynamic(() => import("@/components/plan/PlanShortlistHost"));
export const PlanSummary = dynamic(() => import("@/components/plan/PlanSummary"));
export const PlanVibe = dynamic(() => import("@/components/plan/PlanVibe"));
