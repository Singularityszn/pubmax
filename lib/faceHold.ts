let warmed = false;

/**
 * Once the priced pins are drawn on a cold map visit, fetch the held display
 * and body faces so the next visit paints them from the cache. The hold stays
 * for this document: a late swap would move text the reader is reading.
 */
export function warmHeldFaces(): void {
  if (warmed || typeof document === "undefined") return;
  const root = document.documentElement;
  if (root.dataset.faceHold !== "on") return;
  const fonts = document.fonts;
  if (!fonts || typeof fonts.load !== "function") return;
  warmed = true;
  const families = ["--font-display", "--font-body"]
    .map((name) => root.style.getPropertyValue(name).trim())
    .filter(Boolean);
  const load = () => {
    for (const family of families) fonts.load(`1em ${family}`).catch(() => {});
  };
  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(load, { timeout: 10_000 });
  } else {
    window.setTimeout(load, 0);
  }
}

function isMapPath(pathname: string): boolean {
  return pathname === "/map" || pathname.startsWith("/map/");
}

/**
 * The hold is for the cold map alone. A client navigation to any other page
 * gives that page the faces, which it renders fresh, so no text the reader is
 * reading moves.
 */
export function releaseHeldFacesOffMap(pathname: string): void {
  if (typeof document === "undefined" || isMapPath(pathname)) return;
  delete document.documentElement.dataset.faceHold;
}
