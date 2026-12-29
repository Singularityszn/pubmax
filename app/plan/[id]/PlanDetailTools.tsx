"use client";

import dynamic from "next/dynamic";

export const CompletedPlanUsualLot = dynamic(() => import("@/components/plan/CompletedPlanUsualLot"));
export const CompletedPlanNextLink = dynamic(() => import("@/components/plan/CompletedPlanUsualLot").then(mod => mod.CompletedPlanNextLink));
export const PlanNightReceipt = dynamic(() => import("@/components/plan/PlanNightReceipt"));
export const PlanShortlistHost = dynamic(() => import("@/components/plan/PlanShortlistHost"));
export const RepeatNight = dynamic(() => import("@/components/plan/RepeatNight"));
export const SparePlaces = dynamic(() => import("@/components/plan/SparePlaces"));

// A plan link draws these five together, and they share most of their code.
// One import gives a visit one copy of that code. With an import for each
// panel, three of them brought their own copy.
export const PlanCard = dynamic(() => import("./planDetailPanels").then(mod => mod.default.PlanCard));
export const PlanCrew = dynamic(() => import("./planDetailPanels").then(mod => mod.default.PlanCrew));
export const PlanInviteNextStep = dynamic(() => import("./planDetailPanels").then(mod => mod.default.PlanInviteNextStep));
export const PlanSummary = dynamic(() => import("./planDetailPanels").then(mod => mod.default.PlanSummary));
export const PlanVibe = dynamic(() => import("./planDetailPanels").then(mod => mod.default.PlanVibe));
