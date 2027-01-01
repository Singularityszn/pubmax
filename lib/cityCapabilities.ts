import {
  DEFAULT_CITY_ID,
  parseCityId,
  type CityId,
} from "@/lib/cities";
import { isoDate, PINT_DATASET_OBSERVED_AT } from "@/lib/dataFreshness";

type CityReleaseTier = "flagship" | "core" | "preview";
export type CapabilityAvailability = "available" | "limited" | "unavailable";

export type CityCapabilityEvidence = Readonly<{
  availability: CapabilityAvailability;
  /** ISO collection/review date, or null when no dated evidence exists. */
  asOf: string | null;
  explanation: string;
}>;

export type CityCapabilityProfile = Readonly<{
  cityId: CityId;
  releaseTier: CityReleaseTier;
  map: CityCapabilityEvidence;
  prices: CityCapabilityEvidence;
  events: CityCapabilityEvidence;
  routes: CityCapabilityEvidence;
  transport: CityCapabilityEvidence;
  heritage: CityCapabilityEvidence;
}>;

const MAP_AVAILABLE: CityCapabilityEvidence = {
  availability: "available",
  asOf: null,
  explanation: "Browse and search pubs here.",
};

const PRICES_COVERAGE_VARIES: CityCapabilityEvidence = {
  availability: "unavailable",
  asOf: null,
  explanation: "Some places have no prices yet.",
};

const EVENTS_LONDON_ONLY: CityCapabilityEvidence = {
  availability: "unavailable",
  asOf: null,
  explanation: "No events here yet.",
};

const ROUTES_AVAILABLE: CityCapabilityEvidence = {
  availability: "available",
  asOf: null,
  explanation: "Crawls and landmarks here.",
};

const HERITAGE_AVAILABLE: CityCapabilityEvidence = {
  availability: "available",
  asOf: null,
  explanation: "Landmarks and local history here.",
};

const TRANSPORT_LIMITED: CityCapabilityEvidence = {
  availability: "limited",
  asOf: null,
  explanation: "Stations only. No live travel here yet.",
};

const TRANSPORT_NOT_YET_AVAILABLE: CityCapabilityEvidence = {
  availability: "unavailable",
  asOf: null,
  explanation: "No travel help here yet.",
};

const EDITORIAL_NOT_YET_AVAILABLE: CityCapabilityEvidence = {
  availability: "unavailable",
  asOf: null,
  explanation: "No crawls or history here yet.",
};

function editorialCoreCity(
  cityId: Exclude<CityId, "london" | "bath">,
  transport: CityCapabilityEvidence = TRANSPORT_NOT_YET_AVAILABLE,
): CityCapabilityProfile {
  return {
    cityId,
    releaseTier: "core",
    map: MAP_AVAILABLE,
    prices: PRICES_COVERAGE_VARIES,
    events: EVENTS_LONDON_ONLY,
    routes: ROUTES_AVAILABLE,
    transport,
    heritage: HERITAGE_AVAILABLE,
  };
}

/**
 * A city whose pack is the MAP and nothing else: pubs to browse and search,
 * with no reviewed crawls, heritage or transport help yet. Kept beside
 * editorialCoreCity so the two answers cannot drift into one vague middle.
 */
function mapOnlyCity(
  cityId: Extract<CityId, "bath" | "birmingham" | "leeds" | "llandudno">,
  releaseTier: Extract<CityReleaseTier, "core" | "preview">,
): CityCapabilityProfile {
  return {
    cityId,
    releaseTier,
    map: MAP_AVAILABLE,
    prices: PRICES_COVERAGE_VARIES,
    events: EVENTS_LONDON_ONLY,
    routes: EDITORIAL_NOT_YET_AVAILABLE,
    transport: TRANSPORT_NOT_YET_AVAILABLE,
    heritage: EDITORIAL_NOT_YET_AVAILABLE,
  };
}

const CITY_CAPABILITY_PROFILES = {
  london: {
    cityId: "london",
    releaseTier: "flagship",
    map: MAP_AVAILABLE,
    prices: {
      availability: "available",
      asOf: isoDate(PINT_DATASET_OBSERVED_AT),
      explanation: "London pint prices.",
    },
    events: {
      availability: "available",
      asOf: null,
      explanation: "Deals, music, quizzes and sport in London.",
    },
    routes: ROUTES_AVAILABLE,
    transport: {
      availability: "available",
      asOf: null,
      explanation: "TfL routes, live status and the way home.",
    },
    heritage: HERITAGE_AVAILABLE,
  },
  manchester: editorialCoreCity("manchester", TRANSPORT_LIMITED),
  birmingham: mapOnlyCity("birmingham", "core"),
  leeds: mapOnlyCity("leeds", "core"),
  liverpool: editorialCoreCity("liverpool", TRANSPORT_LIMITED),
  oxford: editorialCoreCity("oxford"),
  durham: editorialCoreCity("durham"),
  glasgow: editorialCoreCity("glasgow", TRANSPORT_LIMITED),
  bristol: editorialCoreCity("bristol"),
  cambridge: editorialCoreCity("cambridge"),
  bath: mapOnlyCity("bath", "core"),
  llandudno: mapOnlyCity("llandudno", "preview"),
} as const satisfies Record<CityId, CityCapabilityProfile>;

export function getCityCapabilityProfile(
  rawCityId: string | null | undefined,
): CityCapabilityProfile {
  return CITY_CAPABILITY_PROFILES[parseCityId(rawCityId) ?? DEFAULT_CITY_ID];
}
