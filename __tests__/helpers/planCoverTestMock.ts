export function planCoverPresetWithoutUpload(
  original: unknown,
) {
  return { ...(original as typeof import("@/components/plan/planCoverPreset")), savePendingPlanCover: async () => undefined };
}
