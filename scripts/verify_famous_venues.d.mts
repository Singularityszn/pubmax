export type FamousVenueOutcome = "confirmed" | "closed" | "unverified" | "withhold";

export type FamousVenueCheck = {
  id: string;
  outcome: FamousVenueOutcome;
};

export function applyVerification<Row extends { id: string }>(
  packs: Map<string, Row[]>,
  checks: readonly FamousVenueCheck[],
  verifiedDay: string,
): Map<string, Array<Row & { observedAt?: string; expiresAt?: string }>>;

export function summarizeVerification(checks: readonly FamousVenueCheck[]): {
  rowsChecked: number;
  confirmed: number;
  closed: string[];
  unverified: string[];
};

export type FamousVenueRow = {
  id: string;
  name: string;
  address: string;
  borough?: string;
  lat?: number;
  lng?: number;
  sourceUrl: string;
  placesNameAliases?: string[];
  fameGates?: ReadonlyArray<{ sourceUrl: string }>;
  story?: { sourceUrl: string };
  anchor?: { sourceUrl: string };
};

export type AnchorSourceHead = (url: string) => Promise<{
  status: number;
  location: string | null;
}>;

export const headAnchorSource: AnchorSourceHead;

export function anchorRenewalBlock(
  row: FamousVenueRow,
  headSource: AnchorSourceHead,
): Promise<
  | "anchor_missing"
  | "anchor_source_not_row_source"
  | "anchor_source_unreachable"
  | "anchor_source_redirected"
  | null
>;

export type PlacesVenueCheck = FamousVenueCheck & {
  method: "places_text_search";
  sourceUrl: string;
  result: string;
  textQuery: string;
  placeId: string | null;
  matchReason: string | null;
  evidenceFetchedAt: string | null;
};

export function verifyRowWithPlaces(
  row: FamousVenueRow,
  searchText: (textQuery: string) => Promise<{
    fetchedAt?: string;
    httpStatus?: number;
    body?: unknown;
  }>,
  headSource: AnchorSourceHead,
): Promise<PlacesVenueCheck>;

export function toCommittedPlacesCheck(check: PlacesVenueCheck): {
  id: string;
  method: "places_text_search";
  sourceUrl: string;
  outcome: FamousVenueOutcome;
  result: string;
  textQuery: string;
  placeId: string | null;
  matchReason: string | null;
  checkedAt: string | null;
};

export function parseVerificationLimit(argv: readonly string[]): number | null;

export function remainingBatchSize(limit: number, alreadyVerifiedToday: number): number;

export function idsCoveredByPartialVerifications(
  artifacts: ReadonlyArray<{ verifiedAt?: string; checks?: ReadonlyArray<{ id?: unknown }> }>,
  seedIds: Iterable<string>,
): string[];

export function selectVerificationBatch<
  Entry extends { row: { id: string; observedAt?: string } },
>(
  entries: readonly Entry[],
  options?: { limit?: number | null; skipIds?: Iterable<string> },
): Entry[];

export function verifyRowWithWebEvidence(
  row: FamousVenueRow,
  record: { id: string; name: string; verdict: string; evidence: Array<{ url: string; publishedOrSeenAt: string | null; fetchedAt: string; shows: string }>; note?: string },
  headSource: AnchorSourceHead,
): Promise<{ id: string; outcome: FamousVenueOutcome | "withhold"; verdict: FamousVenueOutcome | "withhold"; result: string; evidence: Array<{ url: string; publishedOrSeenAt: string | null; fetchedAt: string }> }>;

export type WebEntry = { file: string; row: FamousVenueRow; originalRow?: FamousVenueRow; record: { note?: string; [key: string]: unknown }; checkedAt: string };
export function mergeWebEvidence(entries: WebEntry[], secondPass: unknown): WebEntry[];
export function applyWebVerification<Row extends { id: string }>(packs: Map<string, Row[]>, entries: WebEntry[], checks: Array<{ id: string; outcome: string; verdict: string; result: string }>, verifiedDay: string, withholdUnverified?: boolean): {
  packs: Map<string, Array<Row & { observedAt?: string; expiresAt?: string }>>;
  checks: Array<{ id: string; outcome: FamousVenueOutcome; verdict: string; result: string }>;
  withheld: Array<{ id: string; originalSeedRow: FamousVenueRow; previousCheck: { outcome: string }; restorationRequirements: string[] }>;
  removed: string[];
};
