import { useEffect, useRef } from "react";

/** Keeps the chosen chip of a scrolling row on screen. `chosen` names the choice and the chips around it. */
export function useChosenChipInView<Row extends HTMLElement>(chosen: string) {
  const row = useRef<Row>(null);
  useEffect(() => {
    const rail = row.current;
    // "All" stays pressed beside "Open to join", so the last pressed chip is the choice.
    const chip = [...(rail?.querySelectorAll<HTMLElement>("[aria-pressed=true]") ?? [])].at(-1);
    if (!rail || !chip) return;
    // Runs once at the start, then when the screen or the text changes size.
    const size = new ResizeObserver(() => {
      const start = chip.offsetLeft - rail.offsetLeft;
      const hidden = start < rail.scrollLeft || start + chip.offsetWidth > rail.scrollLeft + rail.clientWidth;
      if (hidden) rail.scrollLeft = start - (rail.clientWidth - chip.offsetWidth) / 2;
    });
    size.observe(rail);
    size.observe(chip);
    return () => size.disconnect();
  }, [chosen]);
  return row;
}
