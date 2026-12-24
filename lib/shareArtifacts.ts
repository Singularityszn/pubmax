import { formatGbp } from "@/lib/formatGbp";
import { formatSavedVenueCount } from "@/lib/savedListPresentation";

// Pure text builders for shareable night objects. Pint receipt text is owned
// by lib/pintReceipt.ts.
//
// Rules (mirroring lib/tfl.ts's buildLastPintShareText on the guardian lane):
// - Pure functions only — no window, no navigator, no Date.now. Call sites own
//   URL resolution and the share-sheet/wa.me plumbing (ShareBar, useVenueShare).
// - Honest data only. A missing price, start time, or count is OMITTED, never
//   invented or padded with placeholders.
// - WhatsApp-first tone: short single-message copy that reads like a mate
//   texting the group, closed with the brand line where the object is a story
//   artifact ("Every pint has a story.").
//
// Callers of the night-object builders:
//   plan invite  app/plan/[id]        → ShareBar (via shareCopyForPlan)
//   crawl story  app/crawls/[slug]    → ShareBar
//   bar tab      app/pubs/[id]/BarTabSection.tsx → ShareBar
//   venue        map VenueInspector   → useVenueShare
//   passport     PintPassport         → ShareBar
//   saved list   SavedListDetail      → ShareBar
//   historic pub app/historic/[slug]  → ShareBar
//   year in pints PalYearShare       → shareNightObject
//
// Delivery plumbing is unified in lib/shareSheet.ts (native sheet first,
// wa.me fallback); ShareBar leads with the native button for the same reason.
//
// OG cards: every shared URL now carries one — /p/[id], /historic/[slug],
// /u/[handle] (+ saved lists via /api/list-card), plan via /api/plan-card,
// crawl via /api/crawl-card + /api/chaos-card, venue via the map/city cards,
// bar tab via the venue page metadata, and a
// Year in Pints via /api/year-card.

// £-formatting shared by every builder: only a real, positive, finite number
// becomes a price string — anything else is treated as "price unknown".
function gbp(value: number | null | undefined): string | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? formatGbp(value)
    : null;
}

// "3 stops" / "1 stop" — counts are always honest integers at the call sites.
function countNoun(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

// ── Plan invite ──────────────────────────────────────────────────────────────

export type PlanInviteSpendBand = {
  minGbp: number;
  maxGbp: number;
};

/** Listed pint-price range in GBP, never a per-person total. Missing stop prices return null. */
export function planInviteSpendBandFromListedPrices(
  pricesGbp: readonly (number | null | undefined)[],
): PlanInviteSpendBand | null {
  if (pricesGbp.length === 0) return null;
  const resolved: number[] = [];
  for (const price of pricesGbp) {
    if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) return null;
    resolved.push(price);
  }
  return { minGbp: Math.min(...resolved), maxGbp: Math.max(...resolved) };
}

/** Listed pint price range, collapsing when min and max match. */
export function formatPlanInviteSpendBand(band: PlanInviteSpendBand): string {
  const label = formatGbp;
  const range =
    band.minGbp === band.maxGbp
      ? label(band.minGbp)
      : `${label(band.minGbp)}–${label(band.maxGbp)}`;
  return `${range} per pint`;
}

export type PlanInviteShareInput = {
  title: string;
  stopCount: number;
  // Pre-formatted London wall clock ("19:00") from planPresentation's
  // startLabel — null when the start time didn't parse (never guessed here).
  startClock?: string | null;
  // Min–max of listed stop prices only. Omitted when any stop price is missing.
  spendBand?: PlanInviteSpendBand | null;
};

export function buildPlanInviteShareText(input: PlanInviteShareInput): string {
  const { title, stopCount, startClock, spendBand } = input;
  // A message opens with a capital: the plan page passes "a night out in Soho".
  const opener = title.charAt(0).toUpperCase() + title.slice(1);
  const parts = [opener];
  if (startClock) parts.push(startClock);
  parts.push(countNoun(stopCount, "stop"));
  if (spendBand) parts.push(formatPlanInviteSpendBand(spendBand));
  return `${parts.join(" · ")}. Can you make it?`;
}

// ── Pint drop ──────────────────────────────────────────────────────────────

export type PintDropShareInput = {
  venueName: string;
  priceGbp?: number | null;
  // Display handle ("@old_ken" already resolved by the call site).
  handle?: string | null;
};

export function buildPintDropShareText(input: PintDropShareInput): string {
  const { venueName, handle } = input;
  const price = gbp(input.priceGbp);
  const opener = handle
    ? `${handle} logged a pint at ${venueName}`
    : `Logged a pint at ${venueName}`;
  return `${opener}${price ? `, ${price}` : ""}. Logged on PUBMAXX.`;
}

// ── Crawl story ──────────────────────────────────────────────────────────────

export type CrawlShareInput = {
  title: string;
  stopCount: number;
  // Sum of the priced stops; 0 / null means no priced stop, so no money line.
  totalGbp?: number | null;
};

export function buildCrawlShareText(input: CrawlShareInput): string {
  const { title, stopCount } = input;
  const total = gbp(input.totalGbp);
  return `${title}. ${countNoun(stopCount, "stop")}${
    total ? `, ${total} a round` : ""
  }. Listed on PUBMAXX.`;
}

// ── Venue (map inspector share) ──────────────────────────────────────────────

export type VenueShareInput = {
  name: string;
  // Curated / baseline cheapest pint — used when no shareable logged price.
  // Omitted from the message when unknown.
  cheapestPintGbp?: number | null;
  /**
   * People-logged pint that already earns map authority (a corroborated
   * community candidate, or a contributor figure the product
   * already paints on the pin). An
   * uncorroborated sheet-only report must never arrive here: that would
   * share a figure as if it painted the map.
   */
  loggedPintGbp?: number | null;
  /**
   * Day label for the logged pint ("today" / "yesterday" / "3 Jul" from
   * formatPriceDay). Required with loggedPintGbp — without a day the
   * builder falls back to the curated line rather than dating nothing.
   */
  loggedDay?: string | null;
  /**
   * The drink view the sheet shows (lib/venueShareLens.ts). Present means the
   * sheet's price is that drink's, so no pint figure is shared. Null names no price.
   */
  lens?: { label: string; priceGbp: number } | null;
};

export function buildVenueShareText(input: VenueShareInput): string {
  if (input.lens !== undefined) {
    const lensPrice = gbp(input.lens?.priceGbp);
    return input.lens && lensPrice
      ? `${input.name}. ${input.lens.label} for ${lensPrice}. On the PUBMAXX map.`
      : `${input.name}, on the PUBMAXX map.`;
  }
  const logged = gbp(input.loggedPintGbp);
  const day = input.loggedDay?.trim() ?? "";
  // People-logged wins when it carries both a figure and a day: that is the
  // honesty the share owes. Curated "Pints from" stays the fallback tone.
  if (logged && day) {
    return `${input.name}. ${logged} a pint. On the PUBMAXX map.`;
  }
  const price = gbp(input.cheapestPintGbp);
  return price
    ? `${input.name}. Pints from ${price}. On the PUBMAXX map.`
    : `${input.name}, on the PUBMAXX map.`;
}

// ── Bar tab (venue recap page) ───────────────────────────────────────────────

export type BarTabShareInput = {
  venueName: string;
};

export function buildBarTabShareText(input: BarTabShareInput): string {
  return `Recent pints logged at ${input.venueName} on PUBMAXX.`;
}

// ── Pint Passport (profile recap) ────────────────────────────────────────────

export type PassportShareInput = {
  displayName: string;
  pubs: number;
  boroughs: number;
  /** The borough count includes the City of London when true. */
  cityVisited?: boolean;
  pints: number;
  isEmpty: boolean;
};

export function buildPassportShareText(input: PassportShareInput): string {
  if (input.isEmpty) {
    return "Start a Pint Passport on PUBMAXX. Every pint stamps a page.";
  }
  const { displayName, pubs, boroughs, pints } = input;
  const areas = input.cityVisited
    ? `${boroughs > 1 ? `${countNoun(boroughs - 1, "borough")} + ` : ""}the City of London`
    : countNoun(boroughs, "borough");
  return `${displayName} · ${countNoun(pubs, "pub")} · ${areas} · ${countNoun(pints, "pint")} on PUBMAXX`;
}

// ── Saved list ───────────────────────────────────────────────────────────────

export type SavedListShareInput = {
  owner: string;
  listType: string;
  venueCount: number;
};

export function buildSavedListShareText(input: SavedListShareInput): string {
  return `${input.owner}'s ${input.listType} list. ${formatSavedVenueCount(
    input.venueCount,
  )} on PUBMAXX.`;
}

// ── Historic pub ─────────────────────────────────────────────────────────────

export type HistoricPubShareInput = {
  name: string;
  // The editorial hook line from the historic pack, when one exists.
  hook?: string | null;
};

export function buildHistoricPubShareText(input: HistoricPubShareInput): string {
  const hook = input.hook?.trim();
  return hook || `${input.name}. A historic London pub.`;
}

// ── Year in Pints (the Pal's year read back, lib/yearInPints.ts) ─────────────

export type YearInPintsShareInput = {
  // "My 2026 so far" / "My 2026 in pints" (yearShareHeading).
  heading: string;
  // Only the counts the person ticked; an unticked count is undefined.
  pubs?: number;
  nights?: number;
  stops?: number;
  prices?: number;
};

export function buildYearInPintsShareText(input: YearInPintsShareInput): string {
  const parts: string[] = [];
  if (input.pubs) parts.push(`${countNoun(input.pubs, "pub")} visited`);
  if (input.nights) parts.push(`${countNoun(input.nights, "night")} out`);
  if (input.stops) parts.push(`${countNoun(input.stops, "stop")} walked`);
  if (input.prices) parts.push(`${countNoun(input.prices, "price")} mapped`);
  return `${input.heading}${parts.length > 0 ? `: ${parts.join(", ")}` : ""}. Read yours on PUBMAXX.`;
}

// ── wa.me deep link ──────────────────────────────────────────────────────────
// The one WhatsApp URL builder: message text first, then the absolute URL
// when the artifact points somewhere. components/share/ShareBar.tsx and
// lib/tfl's lastPintShareHref both call this rather than building their own.
// Self-contained messages (Last Pint) simply pass no URL.

export function whatsappShareHref(text: string, url?: string): string {
  const payload = url ? `${text} ${url}` : text;
  return `https://wa.me/?text=${encodeURIComponent(payload)}`;
}
