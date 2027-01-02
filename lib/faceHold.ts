/** The web faces of app/brand-faces.css, which the hold keeps off the page. */
const HELD_FACES = ["Bricolage Grotesque", "Plus Jakarta Sans"];

let warmed = false;

/**
 * Once the priced pins are drawn on a cold map visit, fetch the held display
 * and body faces, then show them together. Every other page does this from
 * public/theme-init.js, because `font-display: optional` alone keeps a page on
 * the fallbacks when a face is a moment late. The fallbacks carry the same
 * measures (app/brand-faces.css), so the change moves almost nothing. If a
 * face cannot load, the hold stays and the next page tries again.
 */
export function warmHeldFaces(): void {
  if (warmed || typeof document === "undefined") return;
  const root = document.documentElement;
  if (root.dataset.faceHold !== "on") return;
  const fonts = document.fonts;
  if (!fonts || typeof fonts.load !== "function") return;
  warmed = true;
  const load = () => {
    Promise.all(HELD_FACES.map((family) => fonts.load(`1em "${family}"`)))
      .then((faces) => {
        if (faces.every((loaded) => loaded.length > 0)) delete root.dataset.faceHold;
      })
      .catch(() => {});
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

/** A reader who leaves the cold map has no pins to wait for. On other pages this is the second try. */
export function releaseHeldFacesOffMap(pathname: string): void {
  if (!isMapPath(pathname)) warmHeldFaces();
}
