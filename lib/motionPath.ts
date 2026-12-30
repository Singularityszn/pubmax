import { prefersReducedMotion } from "@/lib/reducedMotion";

function moves(element: Element | null | undefined): element is Element {
  return Boolean(element) && typeof element?.animate === "function" && !prefersReducedMotion();
}

/** The Social door, where a person's saved pubs live: the dock on a phone, the bar on a computer. */
export const SAVED_HOME = '.mobileTab[href^="/social"] .mobileTabIcon, .siteNavLink[href^="/social"] svg';

/** Flattens an element on impact, then lets it stretch and settle. */
export function squash(element: Element | null | undefined): void {
  if (!moves(element)) return;
  element.animate([
    { transform: "scale(1, 1)", easing: "cubic-bezier(0.4, 0, 1, 1)" },
    { transform: "scale(1.28, 0.7)", offset: 0.22, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
    { transform: "scale(0.84, 1.22)", offset: 0.5 },
    { transform: "scale(1.08, 0.94)", offset: 0.75 },
    { transform: "scale(1, 1)" },
  ], { duration: 460 });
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
  const lift = Math.max(Math.min(y, 0) - Math.min(140, 48 + Math.abs(x) * 0.25), 12 - from.top);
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
  const duration = 620;
  copy.animate([
    { transform: "translateY(0) scale(1)", easing: "cubic-bezier(0.2, 0.7, 0.5, 1)" },
    { transform: `translateY(${lift}px) scale(1.35)`, offset: 0.42, easing: "cubic-bezier(0.5, 0, 0.9, 0.6)" },
    { transform: `translateY(${y}px) scale(0.7)` },
  ], { duration, fill: "forwards" });
  const travel = track.animate([{ transform: "translateX(0)" }, { transform: `translateX(${x}px)` }], { duration, fill: "forwards" });
  const land = () => { track.remove(); squash(landing); };
  travel.onfinish = land;
  travel.oncancel = () => track.remove();
}

const GENIE_ROWS = 18;
const GENIE_STEPS = 16;
const GENIE_MOUTH = 12;

/**
 * Pours a panel into the first visible match of `target`: the edge nearest the
 * target narrows first and the rest follows it in. Resolves when it is gone,
 * and at once when nothing can move.
 */
export async function pourInto(panel: Element | null | undefined, target: string): Promise<void> {
  if (!moves(panel)) return;
  const mouth = Array.from(document.querySelectorAll(target)).find(onScreen);
  if (!mouth) return;
  const box = panel.getBoundingClientRect();
  const end = mouth.getBoundingClientRect();
  const endX = end.left + end.width / 2 - box.left;
  const endY = end.top + end.height / 2 - box.top;
  // A panel can only show inside its own box, so when the target is beside it
  // the mouth waits at the nearest edge and the whole panel slides across.
  const mouthX = Math.min(Math.max(endX, GENIE_MOUTH), box.width - GENIE_MOUTH);
  const upward = endY < box.height / 2;
  const ease = (value: number) => value * value * (3 - 2 * value);
  const frames = Array.from({ length: GENIE_STEPS + 1 }, (_, step): Keyframe => {
    const time = step / GENIE_STEPS;
    const squeeze = ease(Math.min(1, time * 1.9));
    const travel = ease(Math.max(0, (time - 0.25) / 0.75));
    const scale = 1 - 0.95 * travel;
    const left = Array<string>();
    const right = Array<string>();
    for (let row = 0; row <= GENIE_ROWS; row += 1) {
      const depth = row / GENIE_ROWS;
      const near = upward ? 1 - depth : depth;
      const pinch = squeeze * ease(Math.min(1, near + travel));
      const lineLeft = (mouthX - GENIE_MOUTH) * pinch;
      const lineRight = box.width + (mouthX + GENIE_MOUTH - box.width) * pinch;
      left.push(`${lineLeft.toFixed(1)}px ${(depth * 100).toFixed(1)}%`);
      right.unshift(`${lineRight.toFixed(1)}px ${(depth * 100).toFixed(1)}%`);
    }
    const mouthY = upward ? 0 : box.height;
    const shift = (endY - mouthY) * travel;
    return {
      offset: time,
      clipPath: `polygon(${[...left, ...right].join(", ")})`,
      transform: `translate(${((endX - mouthX) * travel).toFixed(1)}px, ${shift.toFixed(1)}px) scaleY(${scale.toFixed(3)})`,
      transformOrigin: `0 ${mouthY}px`,
      opacity: step === GENIE_STEPS ? 0 : 1,
    };
  });
  try {
    await panel.animate(frames, { duration: 420, fill: "forwards" }).finished;
    squash(mouth);
  } catch {
    // The panel left the page before it finished.
  }
}
