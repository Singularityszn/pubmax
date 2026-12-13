import {
  localClock,
  openStateAtClock,
  type LocalClock,
  type WeeklyOpeningHours,
} from "@/lib/busyness";
import { haversineKm } from "@/lib/haversine";
import { openingHoursAreFresh } from "@/lib/planRouteEvidence";
import {
  walkMinutesFromKm,
  WALKABLE_RADIUS_KM,
  WIDENED_RADIUS_KM,
  type NearMeScope,
} from "@/lib/nearMeAnswer";
import { venueKindLabel } from "@/lib/venueKindFilters";
import type { VenueKind } from "@/lib/venues";

export const NEAR_MODES = ["pint", "desk"] as const;
export type NearMode = (typeof NEAR_MODES)[number];

export const NEAR_MODE_STORAGE_KEY = "pubmax:near-mode:v1";
export const NEAR_MODE_QUERY = "mode";

/** Desk-mode kinds. A pub joins only when OSM explicitly states WLAN. */
export const DESK_MODE_KINDS = [
  "cafe",
  "coworking",
  "library",
  "hotel_lounge",
] as const satisfies readonly VenueKind[];

export const DESK_KIND_FILTERS = ["all", "coworking", "cafe", "library"] as const;
export type DeskKindFilter = (typeof DESK_KIND_FILTERS)[number];

const DESK_MAX_ANSWERS = 5;

/**
 * ONE clock for a desk card. The rank key (`openNow`) and the human hours line
 * are two readings of the same door, so they may not read two zones: a viewer
 * whose device sat west of London used to be told `Open until 22:00` about a
 * venue the same card had already ranked as shut. Every desk in the pack is in
 * London, so London is what both answer from unless a caller names one zone
 * for both.
 */
export const DESK_TIME_ZONE = "Europe/London";

/**
 * The walkable ring a desk card is bucketed into before anything else is
 * compared. 0.4 km is about a five minute walk at the pint lane's pace.
 *
 * Distance is the FIRST rank key, the same anonymous locality basis pint mode
 * answers from. Amenity richness USED TO be ordered ahead of it, which put a
 * wifi-tagged cafe a kilometre away above an untagged one sixty metres from
 * the reader, and most London cafes carry no `internet_access` tag at all. The
 * bucket is what makes the later keys decide anything: raw metres would settle
 * every pair before amenity or open-now was ever read.
 */
const DESK_DISTANCE_RING_KM = 0.4;

/** Which walkable ring a distance sits in. Lower is nearer. */
function deskDistanceRing(km: number): number {
  if (!Number.isFinite(km) || km <= 0) return 0;
  return Math.floor(km / DESK_DISTANCE_RING_KM);
}

export type WifiState = "yes" | "no" | "unknown";
export type LaptopState = "allowed" | "unknown";
export type InternetAccessEvidence = "wlan" | "internet" | "wired" | "terminal" | "customers" | "no";
export type VerifiedWorkAccessEvidence = {
  statement: string;
  topic?: "wifi";
  dayPassEndsAtLocal?: string;
  sourceName: string;
  sourceUrl: string;
  observedAt: string;
};

export type DeskPoint = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  kind: VenueKind;
  wifi: WifiState;
  internetAccess?: InternetAccessEvidence[];
  verifiedWorkAccess?: VerifiedWorkAccessEvidence[];
  laptop: LaptopState;
  openingHours: WeeklyOpeningHours | null;
  hoursRaw?: string | null;
  address?: string;
};

export type DeskCard = {
  id: string;
  name: string;
  kind: VenueKind;
  kindLabel: string;
  lat: number;
  lng: number;
  address: string;
  distanceKm?: number;
  walkMinutes?: number;
  wifi: WifiState;
  internetAccess: InternetAccessEvidence[];
  verifiedWorkAccess: VerifiedWorkAccessEvidence[];
  laptop: LaptopState;
  openNow: boolean | "unknown";
  amenityLines: string[];
  hoursCaption: string;
  hoursRaw: string | null;
  source: "osm";
};

export type DeskAnswer = {
  hero: DeskCard | null;
  cards: DeskCard[];
  hoursObservedAt?: string | null;
  scope: NearMeScope;
  radiusKm: number;
  collapsedChains: string[];
};

export type RankDeskOptions = {
  now?: Date;
  timeZone?: string;
  observedAt?: string | null;
  walkableRadiusKm?: number;
  widenedRadiusKm?: number;
  maxAnswers?: number;
  kindFilter?: DeskKindFilter;
};

export function parseNearModeParam(raw: string | null | undefined): NearMode | null {
  if (raw === "pint" || raw === "desk") return raw;
  return null;
}

/**
 * Whether the URL itself names what the page shows: a patch, a locate request
 * or a poster scan. Such a link is shared, so it has to read the same for every
 * visitor. The remembered mode is a convenience for the bare `/near` only; it
 * may not turn `/near?patch=soho` into Desk for one person and Pint for another.
 */
export function nearUrlNamesContent(params: Pick<URLSearchParams, "get">): boolean {
  return ["patch", "locate", "src"].some((key) => params.get(key) !== null);
}

export function resolveNearMode(
  param: string | null | undefined,
  remembered: string | null | undefined,
): NearMode {
  return parseNearModeParam(param)
    ?? parseNearModeParam(remembered)
    ?? "pint";
}

/**
 * Whether tapping `next` is a SWITCH. Tapping the live pill, or an arrow key
 * that lands back on it, moves nobody, so it may not spend a URL write or
 * count as a `near_mode_switched`.
 */
export function shouldSwitchNearMode(current: NearMode, next: NearMode): boolean {
  return current !== next;
}

/**
 * The query a desk answer writes when it lands on an area.
 *
 * It carries `mode=desk` itself rather than trusting the search string it was
 * handed. The mode switch commits its own navigation asynchronously, so a
 * patch write composed from the live URL could land first and publish a link
 * that opens in pint mode.
 */
export function deskPatchQuery(search: string, patchId: string): string {
  const params = new URLSearchParams(search);
  params.set(NEAR_MODE_QUERY, "desk");
  params.set("patch", patchId);
  return params.toString();
}

export function wifiFromOsm(value: string | null | undefined): WifiState {
  const tokens = typeof value === "string"
    ? value.split(";").map((token) => token.trim().toLowerCase())
    : [];
  if (tokens.includes("wlan")) return "yes";
  if (tokens.includes("no")) return "no";
  return "unknown";
}

export function internetAccessFromOsm(value: string | null | undefined): InternetAccessEvidence[] {
  const tokens = typeof value === "string"
    ? value.split(";").map((token) => token.trim().toLowerCase())
    : [];
  const evidence: InternetAccessEvidence[] = [];
  if (tokens.includes("wlan")) evidence.push("wlan");
  if (tokens.includes("yes")) evidence.push("internet");
  if (tokens.includes("wired")) evidence.push("wired");
  if (tokens.includes("terminal")) evidence.push("terminal");
  if (tokens.includes("customers")) evidence.push("customers");
  if (tokens.includes("no")) evidence.push("no");
  return evidence;
}

export function laptopFromOsm(
  laptop: string | null | undefined,
  laptopFriendly: string | null | undefined,
): LaptopState {
  const values = [laptop, laptopFriendly]
    .filter((value): value is string => typeof value === "string")
    .map((value) => value.trim().toLowerCase());
  return values.includes("yes") ? "allowed" : "unknown";
}

export function isDeskEligible(input: { kind: VenueKind; wifi: WifiState }): boolean {
  if ((DESK_MODE_KINDS as readonly VenueKind[]).includes(input.kind)) return true;
  return input.kind === "pub" && input.wifi === "yes";
}

export function deskWifiCaption(wifi: WifiState): string {
  if (wifi === "yes") return "Wi-Fi listed";
  if (wifi === "no") return "Internet access marked no";
  return "Wi-Fi not stated";
}

export function deskLaptopCaption(laptop: LaptopState): string {
  return laptop === "allowed" ? "Laptop use listed" : "Laptop use not stated";
}

export function deskAmenityLines(
  wifi: WifiState,
  laptop: LaptopState,
  internetAccess?: readonly InternetAccessEvidence[],
): string[] {
  const evidence = internetAccess?.length
    ? internetAccess
    : wifi === "yes" ? ["wlan"]
      : wifi === "no" ? ["no"]
        : [];
  const wifiNote = evidence.includes("wlan") ? "" : ", Wi-Fi not stated";
  const lines: string[] = [...new Set(evidence)].map((item) => {
    if (item === "wlan") return "Wi-Fi listed";
    if (item === "internet") return `Internet access listed${wifiNote}`;
    if (item === "wired") return `Wired internet listed${wifiNote}`;
    if (item === "terminal") return `Internet terminal listed${wifiNote}`;
    if (item === "customers") return `Internet access for customers listed${wifiNote}`;
    return "Internet access marked no";
  });
  if (lines.length === 0) lines.push(deskWifiCaption(wifi));
  if (laptop === "allowed") lines.push(deskLaptopCaption(laptop));
  return lines;
}

function clockMinutes(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function formatClockMinutes(minutes: number): string {
  const wrapped = ((minutes % (24 * 60)) + 24 * 60) % (24 * 60);
  const hour = Math.floor(wrapped / 60);
  const minute = wrapped % 60;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/**
 * The sentence for a window the reader is inside right now. `24:00` is not a
 * clock anybody reads, and the pack holds both shapes of it: a `24/7` row parses
 * to `00:00-24:00` every day, and seventy more rows close on midnight.
 */
function openWindowCaption(opens: number, adjustedClose: number): string {
  if (opens === 0 && adjustedClose === 24 * 60) return "Open all day";
  if (adjustedClose % (24 * 60) === 0) return "Open until midnight";
  return `Open until ${formatClockMinutes(adjustedClose)}`;
}

/**
 * The hours line for a clock and the open-now answer already read from it.
 *
 * The card's rank key and its sentence are the same reading, so the caller
 * hands both in rather than asking the same zone a second time.
 */
function hoursCaptionFromClock(
  hours: WeeklyOpeningHours | null | undefined,
  clock: LocalClock,
  open: boolean | "unknown",
): string {
  if (!hours || open === "unknown") return "Hours unknown";
  const windows = hours[clock.weekday] ?? [];

  if (open === true) {
    const spans = [0, -1].flatMap((dayOffset) => (
      hours[(clock.weekday + dayOffset + 7) % 7] ?? []
    ).flatMap((window) => {
      const opens = clockMinutes(window.opens);
      const closes = clockMinutes(window.closes);
      if (opens === null || closes === null || (dayOffset === -1 && closes > opens)) return [];
      const offset = dayOffset * 24 * 60;
      return [[opens + offset, closes + offset + (closes <= opens ? 24 * 60 : 0)] as const];
    }));
    for (const [opens, adjustedClose] of spans) {
      if (clock.minutes >= opens && clock.minutes < adjustedClose) {
        let close = adjustedClose;
        for (let step = 0; step < spans.length; step += 1) {
          const next = spans.find(([start, end]) => start <= close && end > close);
          if (!next) break;
          close = next[1];
        }
        return openWindowCaption(opens, close);
      }
    }
  }

  const laterOpen = windows
    .map((window) => clockMinutes(window.opens))
    .filter((opens): opens is number => opens !== null && opens > clock.minutes)
    .sort((a, b) => a - b)[0];
  return laterOpen === undefined ? "Closed today" : `Opens ${formatClockMinutes(laterOpen)}`;
}

/**
 * One line for the desk card: open until, opens later today, closed today,
 * or hours unknown. Same clock as the card's own `openNow` rank key. Raw OSM
 * syntax stays off this line.
 */
export function deskHoursCaption(
  hours: WeeklyOpeningHours | null | undefined,
  now: Date = new Date(),
  timeZone: string = DESK_TIME_ZONE,
): string {
  if (!hours) return "Hours unknown";
  const clock = localClock(now, timeZone || DESK_TIME_ZONE);
  return hoursCaptionFromClock(hours, clock, openStateAtClock(clock, hours));
}

/**
 * The closed set of chains a desk answer may collapse, and the folded names
 * each one answers to.
 *
 * Only a name ON this table loses its branch and street tokens. Stripping a
 * trailing generic token from EVERY name is what made `Cafe 26` and `Café 54`
 * one key, and one of two independent cafes 386 metres apart then never
 * reached the short list. An independent is never suppressed, so an unlisted
 * name keeps its whole folded self.
 */
export const DESK_CHAINS: ReadonlyArray<{ key: string; names: readonly string[] }> = [
  { key: "caffe nero", names: ["caffe nero", "cafe nero", "nero"] },
  { key: "pret", names: ["pret a manger", "pret"] },
  { key: "costa", names: ["costa coffee", "costa"] },
  { key: "starbucks", names: ["starbucks"] },
  { key: "gails", names: ["gails bakery", "gails"] },
  { key: "black sheep", names: ["black sheep coffee", "black sheep"] },
  { key: "wework", names: ["wework"] },
  { key: "joe and the juice", names: ["joe and the juice", "joe the juice"] },
  { key: "leon", names: ["leon"] },
  { key: "paul", names: ["paul"] },
  { key: "blank street", names: ["blank street coffee", "blank street"] },
  { key: "grind", names: ["grind"] },
  { key: "ole and steen", names: ["ole and steen", "ole steen"] },
];

function foldVenueName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * One deterministic key per venue. Accents and punctuation fall away; a name
 * that opens with a listed chain answers to that chain, whatever branch or
 * street follows it, and every other name keeps its folded self.
 */
export function deskChainKey(name: string): string {
  const folded = foldVenueName(name);
  if (!folded) return folded;
  for (const chain of DESK_CHAINS) {
    for (const chainName of chain.names) {
      if (folded === chainName || folded.startsWith(`${chainName} `)) return chain.key;
    }
  }
  return folded;
}

const DESK_COLLAPSED_CHAINS_ATTRIBUTE = "data-desk-collapsed-chains";

/**
 * The development-only attribute naming which chains a diverse answer put
 * aside. Nothing ships to a reader: production answers no attribute at all,
 * and neither does an answer that collapsed nothing.
 */
export function deskCollapsedChainsAttributes(
  collapsedChains: readonly string[] | null | undefined,
  env: string | undefined = process.env.NODE_ENV,
): Record<string, string> {
  if (env !== "development") return {};
  if (!collapsedChains || collapsedChains.length === 0) return {};
  return { [DESK_COLLAPSED_CHAINS_ATTRIBUTE]: collapsedChains.join(",") };
}

function deskKindFilterNoun(kindFilter: DeskKindFilter): string {
  if (kindFilter === "coworking") return "coworking spaces";
  if (kindFilter === "cafe") return "cafés";
  if (kindFilter === "library") return "libraries";
  return "work spots";
}

export function deskEmptyLine(
  kindFilter: DeskKindFilter = "all",
  patchLabel?: string | null,
): string {
  const area = patchLabel ? ` of ${patchLabel}` : "";
  if (kindFilter === "all") {
    return `No work spots listed within 2.5 km${area}. Try another area or work spot type.`;
  }
  return `No ${deskKindFilterNoun(kindFilter)} listed within 2.5 km${area}. Try another type or area.`;
}

export function deskLoadFailedLine(): string {
  return "Could not check work spots near here.";
}

/** Why a desk answer is about an area rather than about the reader. */
export type DeskPatchReason = "denied" | "unavailable";

/**
 * The one line that says why an area answered instead of the reader's own
 * position, or nothing when nothing is owed.
 *
 * A reason with no area names nothing, and a chosen area with no reason owes
 * no explanation: the drinker picked it. Both are `null` rather than a
 * sentence, because a stale "Location's off" over a located answer is a claim
 * about the device that stopped being true.
 */
export function deskPatchReasonLine(
  areaLabel: string | null | undefined,
  reason: DeskPatchReason | null,
): string | null {
  const label = typeof areaLabel === "string" ? areaLabel.trim() : "";
  if (!label || !reason) return null;
  return reason === "denied"
    ? `Location's off, so here's ${label}.`
    : `No location on this device, so here's ${label}.`;
}

/**
 * The heading over an answer that HAS a hero. An empty locality is the other
 * lane and prints `deskEmptyLine()`, so `"none"` is not a scope this sentence
 * is ever asked about.
 */
export function deskAnswerHeadline(input: {
  scope: Exclude<NearMeScope, "none">;
  patchLabel?: string | null;
  kindFilter?: DeskKindFilter;
}): string {
  const kindFilter = input.kindFilter ?? "all";
  const kind = deskKindFilterNoun(kindFilter);
  const place = input.patchLabel ?? null;
  const title = `${kind[0]?.toUpperCase()}${kind.slice(1)}`;
  if (place) return kindFilter === "all" ? `Somewhere to sit around ${place}` : `${title} around ${place}`;
  if (input.scope === "widened") {
    return kindFilter === "all" ? "Nearest work spots, a bit further out" : `Nearest ${kind}, a bit further out`;
  }
  return kindFilter === "all" ? "Somewhere to sit near you" : `${title} near you`;
}

export function deskWidenCaption(kindFilter: DeskKindFilter = "all"): string {
  return kindFilter === "all"
    ? "Not many work spots on your doorstep. These are a bit further out."
    : `Not many ${deskKindFilterNoun(kindFilter)} close by. These are a bit further out.`;
}

function deskKindLabel(kind: VenueKind): string {
  return kind === "pub" ? "Pub with Wi-Fi" : venueKindLabel(kind);
}

function amenityScore(wifi: WifiState, laptop: LaptopState): number {
  return (wifi === "yes" ? 2 : 0) + (laptop === "allowed" ? 1 : 0);
}

function openRank(state: boolean | "unknown"): number {
  if (state === true) return 0;
  if (state === "unknown") return 1;
  return 2;
}

/**
 * A pool entry with the two things ranking asks about: how far it is, and
 * whether its door is open on the answer's one clock. The wordy half of a card
 * is a projection, so it is built for the five venues that were picked rather
 * than for the thousand that were measured.
 */
type RankedDesk = {
  point: DeskPoint;
  km: number;
  openNow: boolean | "unknown";
  chainKey: string;
};

function toCard(entry: RankedDesk, clock: LocalClock): DeskCard {
  const { point, km } = entry;
  return {
    id: point.id,
    name: point.name,
    kind: point.kind,
    kindLabel: deskKindLabel(point.kind),
    lat: point.lat,
    lng: point.lng,
    address: point.address ?? "",
    ...(typeof km === "number"
      ? { distanceKm: km, walkMinutes: walkMinutesFromKm(km) }
      : {}),
    wifi: point.wifi,
    internetAccess: point.internetAccess ?? (point.wifi === "yes" ? ["wlan"] : point.wifi === "no" ? ["no"] : []),
    verifiedWorkAccess: point.verifiedWorkAccess ?? [],
    laptop: point.laptop,
    openNow: entry.openNow,
    amenityLines: deskAmenityLines(point.wifi, point.laptop, point.internetAccess),
    hoursCaption: hoursCaptionFromClock(point.openingHours, clock, entry.openNow),
    hoursRaw: point.hoursRaw ?? null,
    source: "osm",
  };
}

/**
 * Whether the answer bothers to name the chains it put aside. Only the
 * development debug attribute reads that list, so a reader's phone never
 * spends the pass building it.
 */
function collapsedChainsWanted(): boolean {
  return process.env.NODE_ENV !== "production";
}

function pickDiverseDesks(
  ranked: RankedDesk[],
  max: number,
): { picked: RankedDesk[]; collapsedChains: string[] } {
  const first: RankedDesk[] = [];
  const extras: RankedDesk[] = [];
  const seen = new Set<string>();
  for (const entry of ranked) {
    if (!seen.has(entry.chainKey)) {
      seen.add(entry.chainKey);
      first.push(entry);
    } else {
      extras.push(entry);
    }
  }
  const picked = first.slice(0, max);
  if (picked.length < max) {
    for (const entry of extras) {
      picked.push(entry);
      if (picked.length >= max) break;
    }
  }
  if (!collapsedChainsWanted()) return { picked, collapsedChains: [] };
  const shown = new Set(picked.map((entry) => entry.point.id));
  const collapsed = new Set<string>();
  for (const entry of extras) {
    if (!shown.has(entry.point.id)) collapsed.add(entry.chainKey);
  }
  return { picked, collapsedChains: [...collapsed].sort() };
}

function byDeskRank(a: RankedDesk, b: RankedDesk): number {
  const ring = deskDistanceRing(a.km) - deskDistanceRing(b.km);
  if (ring !== 0) return ring;
  const amenity = amenityScore(b.point.wifi, b.point.laptop)
    - amenityScore(a.point.wifi, a.point.laptop);
  if (amenity !== 0) return amenity;
  const open = openRank(a.openNow) - openRank(b.openNow);
  if (open !== 0) return open;
  return a.km - b.km;
}

export function rankDeskNearMe(
  lat: number,
  lng: number,
  venues: DeskPoint[],
  options: RankDeskOptions = {},
): DeskAnswer {
  const now = options.now ?? new Date();
  const max = Math.max(1, Math.floor(options.maxAnswers ?? DESK_MAX_ANSWERS));
  const walkRadius = Math.max(0.1, options.walkableRadiusKm ?? WALKABLE_RADIUS_KM);
  const wideRadius = Math.max(walkRadius, options.widenedRadiusKm ?? WIDENED_RADIUS_KM);
  const kindFilter = options.kindFilter ?? "all";

  const measured = venues
    .filter((point) => (
      isDeskEligible(point)
      && (kindFilter === "all" || point.kind === kindFilter)
      && Number.isFinite(point.lat)
      && Number.isFinite(point.lng)
    ))
    .map((point) => ({
      point,
      km: haversineKm([lng, lat], [point.lng, point.lat]),
    }))
    .sort((a, b) => a.km - b.km);

  const walkable = measured.filter((entry) => entry.km <= walkRadius);
  const pool = walkable.length > 0
    ? walkable
    : measured.filter((entry) => entry.km <= wideRadius);
  if (pool.length === 0) {
    return { hero: null, cards: [], scope: "none", radiusKm: wideRadius, collapsedChains: [] };
  }

  const clock = localClock(now, options.timeZone || DESK_TIME_ZONE);
  const hoursAreFresh = openingHoursAreFresh(options.observedAt, now.getTime());
  const ranked = pool
    .map((entry) => ({
      point: entry.point,
      km: entry.km,
      openNow: openStateAtClock(clock, hoursAreFresh ? entry.point.openingHours ?? undefined : undefined),
      chainKey: deskChainKey(entry.point.name),
    }))
    .sort(byDeskRank);
  const { picked, collapsedChains } = pickDiverseDesks(ranked, max);
  const cards = picked.map((entry) => toCard(entry, clock));

  return {
    hero: cards[0] ?? null,
    cards,
    hoursObservedAt: options.observedAt,
    scope: walkable.length > 0 ? "walkable" : "widened",
    radiusKm: walkable.length > 0 ? walkRadius : wideRadius,
    collapsedChains,
  };
}
