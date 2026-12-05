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
