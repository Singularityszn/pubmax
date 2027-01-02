// Night OS Ask — shared request/response contracts (ADR 0014).
// Browser-safe types only: no server imports.

import type { PubPalMemoryKind } from "@/lib/palMemoryKinds.mjs";
import type { FoodDietary } from "@/lib/food";
import type { DeskCard } from "@/lib/nearDesk";

export type AskWorkSpot = DeskCard & {
  observedAt: string | null;
  hoursFresh: boolean;
  finderHref: string;
  directionsHref: string;
};

export type AskMenuEvidence = {
  kind: "published-menu";
  itemId: string;
  itemName: string;
  menu: "food" | "drink";
  category: string;
  currency: "GBP";
  serving: string | null;
  caloriesKcal: number | null;
  caloriesProvenance: { source: string; licence: string; observedAt: string; sourceUrl: string } | null;
  dietary: FoodDietary[];
  dietaryProvenance: { source: string; licence: string; observedAt: string; sourceUrl: string } | null;
  observedAt: string | null;
  source: string;
  sourceUrl: string | null;
  licence: string;
  availability: "unknown";
};

const ASK_SOURCE_KINDS = ["directory", "whats-on", "heritage", "community-price", "published-menu", "citymcp", "plan"] as const;

export type AskSource = {
  label: string;
  url?: string;
  kind: typeof ASK_SOURCE_KINDS[number];
};

export function isAskSourceKind(value: unknown): value is AskSource["kind"] {
  return typeof value === "string" && (ASK_SOURCE_KINDS as readonly string[]).includes(value);
}

/** Starts the key of every card from the price search that covers every town. */
export const PRICE_SEARCH_CARD_KEY = "uk-price:";

export type AskCard = {
  key: string;
  venueId: string;
  title: string;
  place: string;
  note: string;
  price: number | null;
  priceContext?: boolean;
  mapOnly?: boolean;
  provenance?: AskSource;
  menuEvidence?: AskMenuEvidence;
  workSpot?: AskWorkSpot;
};

export function askCardSources(cards: readonly AskCard[]): AskSource[] {
  return cards.flatMap((card) => {
    const evidence = card.menuEvidence;
    return [
      ...(card.provenance ? [card.provenance] : []),
      ...[evidence?.caloriesProvenance, evidence?.dietaryProvenance].flatMap((field): AskSource[] => field
        ? [{ kind: "published-menu", label: field.source, url: field.sourceUrl }] : []),
    ];
  });
}

/** One ordered stop of a drafted crawl, with only the facts we hold for it. */
export type AskDraftStop = {
  venueId: string;
  name: string;
  area: string;
  /** Why it was picked, in the ranking's own words. */
  note: string;
  /** The pint price the map and pub page show, or null when none can be stated. */
  priceGbp: number | null;
  priceKind: "recorded" | "estimate" | null;
  /** The drink a recorded price was listed for, when the listing names one. */
  drink: string | null;
  /** Minutes on foot from the stop before. Null at the first stop. */
  walkMinutes: number | null;
};

export type AskDraftRoute = {
  stopIds: string[];
  stopNames: string[];
  stops?: AskDraftStop[];
  /** The Plan area slug that holds every stop, when the ask names no area Plan knows. */
  planArea?: string;
};

export type AskDraftProposal = AskDraftRoute & {
  id: string;
  kind: "draft_plan";
  label: string;
  query: string;
  /** The most the ask said it would pay for one pint. */
  pintLimitGbp?: number;
  routeBudgetPence?: number;
  showPints?: false;
  beerId?: string;
  /** Browser only: earlier versions of this draft, oldest first, for Undo. */
  history?: AskDraftRoute[];
  /** Browser only: pubs this draft has already shown, so a swap offers a new one. */
  shownIds?: string[];
};

export type AskProposal =
  | {
      id: string;
      kind: "open_venue";
      label: string;
      venueId: string;
    }
  | AskDraftProposal
  | {
      id: string;
      kind: "fly_to";
      label: string;
      lat: number;
      lng: number;
      place?: string;
      /**
       * The listed pub the point is, when there is one. A surface off the map
       * opens this pub, because the map only takes `?lat=&lng=` outside a
       * curated city (`parseUkPlaceMapArrival`).
       */
      venueId?: string;
    }
  | {
      id: string;
      kind: "report_occupancy";
      label: string;
      venueId: string;
      level: "empty" | "some-seats" | "full";
    }
  | {
      /** A Pal memory the person may keep. Nothing is saved until they confirm it. */
      id: string;
      kind: "remember_memory";
      label: string;
      memoryKind: PubPalMemoryKind;
      value: string;
      /**
       * Set when the fact replaces (`update`) or withdraws (`delete`) one of the
       * person's confirmed memories (`lib/palMemoryRelation.ts`). The old memory
       * changes only when they confirm this card. Absent is an ordinary add.
       */
      relation?: "update" | "delete";
      supersedesMemoryId?: string;
      supersedesValue?: string;
    };

export type AskTurn = {
  role: "user" | "assistant";
  content: string;
};

type AskResponseStatus = "ready" | "degraded";

export type AskResponseBody = {
  answer: string;
  cards: AskCard[];
  proposals: AskProposal[];
  sources: AskSource[];
  status: AskResponseStatus;
  /** Tools that ran this turn (debug / tests; safe to show in UI as chips). */
  toolsUsed: string[];
};

export const ASK_TOOL_NAMES = [
  "search_venues",
  "whats_on",
  "venue_heritage",
  "venue_prices",
  "city_status",
  "journey",
  "area_buzz",
  "propose_plan",
  "propose_map_action",
  // Pub Pal V0.1 concierge wave (master plan R-015). Same laws as the rest of
  // the allowlist: grounded, provenance on every card, and nothing writes.
  "cheapest_pint_near",
  "tonight_now",
  "venue_drinks",
  "find_desk",
  "report_occupancy",
] as const;

export type AskToolName = (typeof ASK_TOOL_NAMES)[number];

export function isAskToolName(value: string): value is AskToolName {
  return (ASK_TOOL_NAMES as readonly string[]).includes(value);
}

/** Session draft written when the user confirms a draft_plan proposal. */
export const ASK_PLAN_DRAFT_STORAGE_KEY = "pubmax:ask-plan-draft:v1";

export type AskPlanDraft = {
  query: string;
  stopIds: string[];
  stopNames: string[];
  createdAt: string;
  /** The city Ask the map answered for. The draft waits in the tab for an address of that city. */
  cityId?: string;
  /** Who drafted it; Plan keeps the pubs and names whose they were (lib/palPlanHandoff.ts). */
  origin?: "pal" | "map";
  /** The Plan area that holds every drafted pub, when the ask names none. */
  planArea?: string;
};
