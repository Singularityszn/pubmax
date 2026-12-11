import type { VesselKind } from "@/components/brand/VesselGlyph";

export type PlanCoverPreset = { name: string; kind: VesselKind; color: string };

export const PLAN_COVER_PRESETS = [
  { name: "beer", kind: "beer", color: "#EC5677" },
  { name: "wine", kind: "wine", color: "#078673" },
  { name: "cocktail", kind: "cocktail", color: "#0B2E28" },
  { name: "alcohol-free", kind: "af", color: "#EC5677" },
  { name: "coffee", kind: "coffee", color: "#078673" },
  { name: "cream beer", kind: "beer", color: "#F0DCCB" },
] as const satisfies readonly PlanCoverPreset[];
