import { prefersReducedMotion } from "@/lib/reducedMotion";

function moves(element: Element | null | undefined): element is Element {
  return Boolean(element) && typeof element?.animate === "function" && !prefersReducedMotion();
}

/** The Social door, where a person's saved pubs live: the dock on a phone, the bar on a computer. */
export const SAVED_HOME = '.mobileTab[href^="/social"] .mobileTabIcon, .siteNavLink[href^="/social"] svg';

/** One small bounce, so a press or a landing is felt. */
export function squash(element: Element | null | undefined): void {
  if (!moves(element)) return;
  element.animate([
    { transform: "scale(1, 1)" },
    { transform: "scale(1.16, 0.84)", offset: 0.35 },
    { transform: "scale(1, 1)" },
  ], { duration: 180, easing: "ease-out" });
}

function onScreen(element: Element): boolean {
  const box = element.getBoundingClientRect();
  return box.width > 0 && box.bottom > 0 && box.top < window.innerHeight && element.checkVisibility?.() !== false;
}

/**
 * Throws a filled copy of the icon `source` in an arc to the first visible match of `target`,
 * which squashes as it lands. With nowhere to land, nothing flies.
 */
export function throwTo(source: Element | null | undefined, target: string): void {
  if (!moves(source) || !onScreen(source)) return;
  const landing = Array.from(document.querySelectorAll(target)).find(onScreen);
  if (!landing) return;
  const from = source.getBoundingClientRect();
  const to = landing.getBoundingClientRect();
  const x = to.left + to.width / 2 - (from.left + from.width / 2);
  const y = to.top + to.height / 2 - (from.top + from.height / 2);
  // The copy travels sideways at one speed and rises then falls at another,
  // so its path is a curve.
  const lift = Math.max(Math.min(y, 0) - Math.min(72, 24 + Math.abs(x) * 0.15), 12 - from.top);
  const track = document.createElement("div");
  const copy = source.cloneNode(true) as Element;
  copy.setAttribute("fill", "currentColor");
  track.setAttribute("aria-hidden", "true");
  Object.assign(track.style, {
    position: "fixed", left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px`,
    zIndex: "calc(var(--z-modal) + 1)", pointerEvents: "none", color: getComputedStyle(source).color,
  });
  track.append(copy);
  document.body.append(track);
  const duration = 340;
  copy.animate([
    { transform: "translateY(0) scale(1)", easing: "cubic-bezier(0.2, 0.7, 0.5, 1)" },
    { transform: `translateY(${lift}px) scale(1.15)`, offset: 0.42, easing: "cubic-bezier(0.5, 0, 0.9, 0.6)" },
    { transform: `translateY(${y}px) scale(0.7)` },
  ], { duration, fill: "forwards" });
  const travel = track.animate([{ transform: "translateX(0)" }, { transform: `translateX(${x}px)` }], { duration, fill: "forwards" });
  const land = () => { track.remove(); squash(landing); };
  travel.onfinish = land;
  travel.oncancel = () => track.remove();
}
