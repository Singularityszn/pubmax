/** One loader, so a page that warms the Plan form downloads the files the form itself opens with. */
export function loadPlanComposer() {
  return import("./PlanComposer");
}
