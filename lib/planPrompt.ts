/** An invitation and the planner need their reply and route actions at every width. */
export function isPlanOrInvite(pathname: string | null | undefined): boolean {
  return /^\/(?:invite|plan)(?:[/?#]|$)/.test(pathname ?? "");
}

export function nightPanel(): HTMLElement | null {
  return document.querySelector<HTMLElement>(".nightCrawl__stack") ?? document.querySelector<HTMLElement>(".nightCard");
}
