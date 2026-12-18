export function getOpenEarlyDetail(): HTMLElement | null {
  try { return document.querySelector<HTMLElement>(".mapEarlyDetail:popover-open"); }
  catch { return null; }
}
