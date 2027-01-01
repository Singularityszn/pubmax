import type { FreeDates } from "@/lib/friendAvailability";

export type FreeGrant = FreeDates & { owner: string; viewer: string };
export type AvailabilityStore = {
  read(profileId: string, today: string): Promise<FreeGrant[]>;
  replace(profileId: string, expected: string | null, today: string, update: {
    viewers: string[];
    days: string[];
    areaSlug: FreeDates["areaSlug"];
  } | null): Promise<boolean>;
};

const grants = new Map<string, FreeGrant[]>();

export function forgetAvailabilityPair(first: string, second: string) {
  for (const [owner, rows] of grants) {
    if (owner !== first && owner !== second) continue;
    const remaining = rows.filter(row => row.viewer !== first && row.viewer !== second);
    if (remaining.length) grants.set(owner, remaining);
    else grants.delete(owner);
  }
}

export function __resetMemoryAvailability() {
  grants.clear();
}

export const memoryAvailability: AvailabilityStore = {
  async read(profileId, today) {
    const result: FreeGrant[] = [];
    for (const [owner, rows] of grants) {
      if (!rows[0]?.days.some(day => day >= today)) grants.delete(owner);
      else result.push(...rows.filter(row => row.owner === profileId || row.viewer === profileId));
    }
    return result;
  },
  async replace(owner, expected, today, update) {
    const current = grants.get(owner)?.[0];
    if ((current?.days.some(day => day >= today) ? current.revision : null) !== expected) return false;
    if (!update) grants.delete(owner);
    else {
      const { viewers, days, areaSlug } = update;
      const revision = crypto.randomUUID();
      grants.set(owner, viewers.map(viewer => ({ owner, viewer, days, areaSlug, revision })));
    }
    return true;
  },
};
