export function totalPlanPricePence(
  stops: readonly { displayPrice: { pence: number } | null | undefined }[],
): number {
  return stops.reduce((sum, stop) => sum + (stop.displayPrice?.pence ?? 0), 0);
}
