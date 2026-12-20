import { PINS_VISIBLE_EVENT } from "@/lib/performanceMarks";
import { PHONE_MAP_QUERY } from "@/lib/phoneOpeningFrame";
import { getOpenEarlyDetail } from "./getOpenEarlyDetail";

// On a phone, public/map-engine-boot.js draws the first prices with an engine
// that is still downloading. PubMap and the canvas wait for that engine, so
// they do not share the link with it. A stopped boot map, a touch, an open price card,
// the pins or the ceiling also release it.
const HOLD_CEILING_MS = 3_000;

type BootWindow = Window & {
  __pubmaxMapBoot?: { controller: AbortController };
  __pubmaxMapEngine?: Promise<unknown>;
};

let held: Promise<void> | undefined;

export function afterBootEngine(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  return held ??= new Promise<void>((resolve) => {
    const holder = window as BootWindow;
    const boot = holder.__pubmaxMapBoot;
    if (!boot || boot.controller.signal.aborted || !window.matchMedia?.(PHONE_MAP_QUERY).matches) return resolve();
    if (performance.getEntriesByName?.(PINS_VISIBLE_EVENT).length || getOpenEarlyDetail()) return resolve();
    const inputs = ["pointerdown", "keydown"] as const;
    const release = () => {
      window.clearTimeout(ceiling);
      window.removeEventListener(PINS_VISIBLE_EVENT, release);
      boot.controller.signal.removeEventListener("abort", release);
      for (const name of inputs) window.removeEventListener(name, release, true);
      resolve();
    };
    const ceiling = window.setTimeout(release, HOLD_CEILING_MS);
    window.addEventListener(PINS_VISIBLE_EVENT, release);
    boot.controller.signal.addEventListener("abort", release, { once: true });
    for (const name of inputs) window.addEventListener(name, release, true);
    void holder.__pubmaxMapEngine?.then(release, release);
  });
}
