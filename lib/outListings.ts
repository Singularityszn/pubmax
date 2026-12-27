// Out L1 listing policy. The page composes existing What's-On rows into
// Tonight / Tomorrow / Weekend chips. No new API.

const OUT_DAY_WINDOWS = ["tonight", "tomorrow", "weekend"] as const;
export type OutDayWindow = (typeof OUT_DAY_WINDOWS)[number];

function isOutDayWindow(value: unknown): value is OutDayWindow {
  return (OUT_DAY_WINDOWS as readonly string[]).includes(value as string);
}

export function parseOutDayWindow(value: string | null | undefined): OutDayWindow {
  return isOutDayWindow(value) ? value : "tonight";
}

/** The Out API names tonight as `today`. */
export function outWindowToApiDay(window: OutDayWindow): "today" | "tomorrow" | "weekend" {
  return window === "tonight" ? "today" : window;
}
