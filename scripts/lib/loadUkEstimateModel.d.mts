import type { BuiltEstimate, EstimatePoint } from "./ukEstimateModel.mjs";

export function loadUkEstimateModel(
  root: string,
  input: { bundleRows: unknown; computedAt: string },
): Promise<{ estimateFor: (pub: EstimatePoint) => (BuiltEstimate & { computedAt: string }) | null }>;
