const askEvent = (planId: string) => `pubmax:edit-plan:${planId}`;

/** Opens the page's own plan editor from another part of the page. */
export function askToEditPlan(planId: string): void {
  window.dispatchEvent(new CustomEvent(askEvent(planId)));
}

export function onAskToEditPlan(planId: string, open: () => void): () => void {
  window.addEventListener(askEvent(planId), open);
  return () => window.removeEventListener(askEvent(planId), open);
}
