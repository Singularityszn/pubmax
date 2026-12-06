const PUB_ACTIVITY_WINDOW_HOURS = 2;
export const PUB_ACTIVITY_WINDOW_MS = PUB_ACTIVITY_WINDOW_HOURS * 60 * 60_000;

export type TonightPubActivity = {
  checkedAt: number;
  publicPintDrops: number | null;
  openCrewMemberships: number | null;
};

function isCount(value: unknown): boolean {
  return value === null || (typeof value === "number" && Number.isSafeInteger(value) && value >= 0);
}

