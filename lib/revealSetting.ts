/** Opens the settings row that holds this element and brings it into view. */
export function revealSetting(id: string): boolean {
  const target = id ? document.getElementById(id) : null;
  if (!target) return false;
  const row = target.closest("details");
  if (row) row.open = true;
  target.scrollIntoView?.({ block: "start" });
  return true;
}
