// A regular night a drinker added, while the app took them. Nothing adds, shows
// or moderates these rows now. The account export still returns a drinker's own
// rows, and account deletion still walks their board photos.

const REGULAR_NIGHT_REPORT_KINDS = ["quiz", "music", "sport", "comedy", "karaoke", "other"] as const;
type RegularNightReportKind = (typeof REGULAR_NIGHT_REPORT_KINDS)[number];

const REGULAR_NIGHT_REPORT_STATUSES = ["open", "confirmed", "hidden"] as const;
type RegularNightReportStatus = (typeof REGULAR_NIGHT_REPORT_STATUSES)[number];

/** 0 is Sunday, as `Date#getUTCDay` counts. */
type RegularNightReportWeekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/** What the account export carries: the reporter's own fields, never the photo key. */
export type RegularNightReportOwnerFields = {
  id: string;
  venueId: string;
  kind: RegularNightReportKind;
  weekday: RegularNightReportWeekday;
  /** "20:00", or null when the drinker gave no start. */
  startTime: string | null;
  note: string;
  status: RegularNightReportStatus;
  createdAt: string;
  /** The report, or the latest "still on". */
  lastSeenAt: string;
  expiresAt: string;
};

export function isRegularNightReportKind(value: unknown): value is RegularNightReportKind {
  return typeof value === "string" && (REGULAR_NIGHT_REPORT_KINDS as readonly string[]).includes(value);
}

export function isRegularNightReportStatus(value: unknown): value is RegularNightReportStatus {
  return typeof value === "string" && (REGULAR_NIGHT_REPORT_STATUSES as readonly string[]).includes(value);
}

export function readRegularNightWeekday(value: unknown): RegularNightReportWeekday | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 6
    ? (value as RegularNightReportWeekday)
    : null;
}

/** Bucket folder for one account's board photos. Account deletion walks it. */
export function regularNightBoardObjectPrefix(reporterUserId: string): string {
  return `regular-night-boards/${reporterUserId}`;
}
