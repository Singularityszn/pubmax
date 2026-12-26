import type { BoardPricePoints } from "@/lib/points";

/** The most mates one read ranks, so a large follow graph stays a bounded read. */
export const MATES_BOARD_MAX_MATES = 50;

export type MatesBoardRow = {
  handle: string;
  /** True for the reader's own row. */
  self: boolean;
  total: number;
  level: number;
  pricePoints?: BoardPricePoints;
};

export type MatesBoardAnswer = {
  /** "degraded" when somebody's records did not all load, so a total may be low. */
  status: "ready" | "degraded";
  /** True when the reader has more mates than one read ranks. */
  capped: boolean;
  rows: MatesBoardRow[];
  crewTitle?: string;
};

/** The board's people without their points, for a screen that shows only who is out. */
export const MATE_NAMES_PATH = "/api/social/mates-board?view=names";

export type MateNamesAnswer = { rows: Pick<MatesBoardRow, "handle" | "self">[] };

/**
 * The rows in board order: most points first, then by handle.
 * Equal points share a place, and the next place skips, so 1, 1, 3.
 */
export function rankMatesBoard<Row extends MatesBoardRow>(
  rows: readonly Row[],
): (Row & { place: number })[] {
  const sorted = [...rows].sort((a, b) => b.total - a.total || a.handle.localeCompare(b.handle, "en-GB"));
  let place = 0;
  return sorted.map((row, index) => {
    if (index === 0 || row.total !== sorted[index - 1]!.total) place = index + 1;
    return { ...row, place };
  });
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

function parseRow(value: unknown): MatesBoardRow | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const total = count(row.total);
  const level = count(row.level);
  if (typeof row.handle !== "string" || !row.handle || total === null || level === null) {
    return null;
  }
  const result: MatesBoardRow = { handle: row.handle, self: row.self === true, total, level };
  if (row.pricePoints && typeof row.pricePoints === "object") {
    const scores = row.pricePoints as Record<string, unknown>;
    const week = count(scores.week);
    const month = count(scores.month);
    if (week !== null && month !== null) result.pricePoints = { week, month };
  }
  return result;
}

/** The route's answer, or null when it is not one. */
export function parseMatesBoard(value: unknown): MatesBoardAnswer | null {
  if (!value || typeof value !== "object") return null;
  const answer = value as Record<string, unknown>;
  if (answer.status !== "ready" && answer.status !== "degraded") return null;
  if (!Array.isArray(answer.rows)) return null;
  const rows = answer.rows.map(parseRow);
  if (rows.some((row) => row === null)) return null;
  return {
    status: answer.status,
    capped: answer.capped === true,
    rows: rows as MatesBoardRow[],
    ...(typeof answer.crewTitle === "string" && answer.crewTitle ? { crewTitle: answer.crewTitle } : {}),
  };
}

/** The names answer, or null when it is not one. */
export function parseMateNames(value: unknown): MateNamesAnswer | null {
  const rows = (value as { rows?: unknown } | null | undefined)?.rows;
  if (!Array.isArray(rows)) return null;
  const names: MateNamesAnswer["rows"] = [];
  for (const row of rows as (Record<string, unknown> | null)[]) {
    if (typeof row?.handle !== "string" || !row.handle || typeof row.self !== "boolean") return null;
    names.push({ handle: row.handle, self: row.self });
  }
  return { rows: names };
}

export const MATES_BOARD_COPY = {
  kicker: "Points",
  title: "You and your mates",
  lede: "Ranked by points from each person's own records. Only mutual mates see each other here.",
  you: "You",
  noMatesTitle: "No mates on the board yet.",
  noMatesBody: "A mate is someone you follow who follows you back. Find your lot on Social, and they land here.",
  capped: `Showing you and your first ${MATES_BOARD_MAX_MATES} mates by handle.`,
  degraded: "Some records didn't load, so a total may be low. Try again later.",
  loading: "Reading your mates' points.",
  error: "We could not read the board.",
  signIn: "Sign in to see where you stand with your mates.",
  /** The door from the profile's points card and from Social. */
  door: "See you and your mates",
} as const;

export const CREW_BOARD_COPY = {
  title: "Crew leaderboard",
  lede: "All-time points for you and the crew mates you follow who also follow you.",
  noMatesTitle: "Just you on this board.",
  noMatesBody: "Crew members appear here when you follow each other.",
  capped: `Showing you and your first ${MATES_BOARD_MAX_MATES} mutual crew mates by handle.`,
  signIn: "Sign in to see this crew’s points.",
} as const;
