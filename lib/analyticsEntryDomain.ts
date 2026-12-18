export type EntryDomain = "pubmaxxing.com" | "pubmaxxing.co.uk";

export function safeEntryDomain(value: unknown): EntryDomain | undefined {
  return value === "pubmaxxing.com" || value === "pubmaxxing.co.uk" ? value : undefined;
}

// Navigation Timing retains the landing URL after the router changes the address.
// Only the domain label leaves this function, never the URL or query.
export function analyticsEntryDomain(): EntryDomain | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const navigation = window.performance?.getEntriesByType?.("navigation")[0];
    const url = new URL(navigation?.name ?? window.location.href);
    if (url.hostname !== "pubmaxxing.com") return undefined;
    const markers = url.searchParams.getAll("pm_entry");
    if (!markers.length) return "pubmaxxing.com";
    return markers.length === 1 && markers[0] === "uk" ? "pubmaxxing.co.uk" : undefined;
  } catch {
    return undefined;
  }
}
