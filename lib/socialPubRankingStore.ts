import "server-only";

import { SOCIAL_PUB_BANDS, type SocialPubBand, type SocialPubRankingRow } from "@/lib/socialPubRankings";
import { isMissingTableSchema, onMissingDurableWrite, selectStore } from "@/lib/storeBackend";
import { requireSupabaseAdmin, requiresSupabaseStore } from "@/lib/supabase";
import { requireVenueAliasResolver } from "@/lib/venueAliases";

type RankingActor = { profileId: string };

export class SocialPubRankingError extends Error {
  constructor(
    public readonly code: "STALE_RANKING" | "INVALID_RANKING",
    message: string,
  ) {
    super(message);
    this.name = "SocialPubRankingError";
  }
}

type StoredSocialPubRankings = {
  /** Every stored row, under the id it was written with. */
  read(actor: RankingActor): Promise<SocialPubRankingRow[]>;
  /** Places (or moves) a pub between two neighbours that must be adjacent now. */
  place(actor: RankingActor, venueId: string, band: SocialPubBand, aboveVenueId: string | null, belowVenueId: string | null): Promise<void>;
  remove(actor: RankingActor, venueId: string): Promise<boolean>;
};

export type SocialPubRankingStore = StoredSocialPubRankings & {
  /** Every stored row under its own id, for the account export. */
  readStored(actor: RankingActor): Promise<SocialPubRankingRow[]>;
};

export function createMemorySocialPubRankingStore(options: { now?: () => Date } = {}): StoredSocialPubRankings {
  const lists = new Map<string, Map<string, SocialPubRankingRow>>();
  const now = options.now ?? (() => new Date());
  const listFor = (actor: RankingActor) => {
    let list = lists.get(actor.profileId);
    if (!list) {
      list = new Map();
      lists.set(actor.profileId, list);
    }
    return list;
  };
  return {
    async read(actor) {
      return [...listFor(actor).values()].map((row) => ({ ...row }));
    },
    async place(actor, venueId, band, aboveVenueId, belowVenueId) {
      if (!venueId || venueId === aboveVenueId || venueId === belowVenueId) {
        throw new SocialPubRankingError("INVALID_RANKING", "That ranking is not valid.");
      }
      const list = listFor(actor);
      const previous = list.get(venueId);
      list.delete(venueId);
      const stale = () => {
        if (previous) list.set(venueId, previous);
        return new SocialPubRankingError("STALE_RANKING", "Your list changed. Compare again.");
      };
      const above = aboveVenueId ? list.get(aboveVenueId) : undefined;
      const below = belowVenueId ? list.get(belowVenueId) : undefined;
      if ((aboveVenueId && above?.band !== band) || (belowVenueId && below?.band !== band)) throw stale();
      const aboveKey = above?.rankKey ?? null;
      const belowKey = below?.rankKey ?? null;
      if (aboveKey !== null && belowKey !== null && aboveKey >= belowKey) throw stale();
      const between = [...list.values()].some((row) => row.band === band &&
        (aboveKey === null || row.rankKey > aboveKey) && (belowKey === null || row.rankKey < belowKey));
      if (between) throw stale();
      const rankKey = aboveKey === null && belowKey === null ? 1000
        : aboveKey === null ? belowKey! - 1000
          : belowKey === null ? aboveKey + 1000
            : (aboveKey + belowKey) / 2;
      list.set(venueId, { venueId, band, rankKey, updatedAt: now().toISOString() });
    },
    async remove(actor, venueId) {
      return listFor(actor).delete(venueId);
    },
  };
}

const memorySocialPubRankingStore = createMemorySocialPubRankingStore();

async function durableOrMemory<T>(operation: () => Promise<T>, fallback: () => Promise<T>, write: boolean): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (!isMissingTableSchema(error, ["social_pub_rankings"])) throw error;
    if (requiresSupabaseStore()) throw error;
    if (!write) return fallback();
    return onMissingDurableWrite({ storeTag: "social-pub-rankings", migrationHint: "apply migration 0186", fallback });
  }
}

const supabaseSocialPubRankingStore: StoredSocialPubRankings = {
  async read(actor) {
    return durableOrMemory(async () => {
      const { data, error } = await requireSupabaseAdmin().rpc("read_social_pub_rankings", { p_author_profile_id: actor.profileId });
      if (error) throw error;
      return (data ?? []).map((row) => ({
        venueId: String(row.venue_id),
        band: row.band as SocialPubBand,
        rankKey: Number(row.rank_key),
        updatedAt: String(row.updated_at),
      }));
    }, () => memorySocialPubRankingStore.read(actor), false);
  },
  async place(actor, venueId, band, aboveVenueId, belowVenueId) {
    return durableOrMemory(async () => {
      const { error } = await requireSupabaseAdmin().rpc("place_social_pub_ranking", {
        p_author_profile_id: actor.profileId,
        p_venue_id: venueId,
        p_band: band,
        p_above_venue_id: aboveVenueId,
        p_below_venue_id: belowVenueId,
      });
      if (error) {
        if (/stale Social ranking/i.test(error.message)) throw new SocialPubRankingError("STALE_RANKING", "Your list changed. Compare again.");
        if (/invalid Social ranking/i.test(error.message)) throw new SocialPubRankingError("INVALID_RANKING", "That ranking is not valid.");
        throw error;
      }
    }, () => memorySocialPubRankingStore.place(actor, venueId, band, aboveVenueId, belowVenueId), true);
  },
  async remove(actor, venueId) {
    return durableOrMemory(async () => {
      const { data, error } = await requireSupabaseAdmin().rpc("remove_social_pub_ranking", {
        p_author_profile_id: actor.profileId,
        p_venue_id: venueId,
      });
      if (error) throw error;
      return data === true;
    }, () => memorySocialPubRankingStore.remove(actor, venueId), true);
  },
};

const inListOrder = (left: SocialPubRankingRow, right: SocialPubRankingRow) =>
  SOCIAL_PUB_BANDS.indexOf(left.band) - SOCIAL_PUB_BANDS.indexOf(right.band) || left.rankKey - right.rankKey;

/**
 * One list on current pub ids. A pub ranked under a former id and under its
 * current one shows once, where the person put it last. The older row is hidden
 * and stays stored until the person removes the pub. The database wants the two
 * stored rows next to the new place, so a hidden row can be one of them. A ranked
 * pub keeps its stored id when it moves, so the database dates that row again.
 */
export function onePlacePerPub(stored: StoredSocialPubRankings): SocialPubRankingStore {
  async function held(actor: RankingActor) {
    const [rows, aliases] = await Promise.all([stored.read(actor), requireVenueAliasResolver({ joined: false })]);
    const inOrder = [...rows].sort(inListOrder);
    const newest = new Map<string, SocialPubRankingRow>();
    for (const row of inOrder) {
      const pub = aliases.canonical(row.venueId);
      const other = newest.get(pub);
      if (!other || Date.parse(row.updatedAt) > Date.parse(other.updatedAt)) newest.set(pub, row);
    }
    const shown = new Map<string, SocialPubRankingRow>();
    const hidden: SocialPubRankingRow[] = [];
    for (const row of inOrder) {
      const pub = aliases.canonical(row.venueId);
      if (newest.get(pub) === row) shown.set(pub, row);
      else hidden.push(row);
    }
    return { canonical: aliases.canonical, inOrder, shown, hidden };
  }
  return {
    readStored: (actor) => stored.read(actor),
    async read(actor) {
      return [...(await held(actor)).shown].map(([venueId, row]) => ({ ...row, venueId }));
    },
    async place(actor, venueId, band, aboveVenueId, belowVenueId) {
      const { canonical, inOrder, shown, hidden } = await held(actor);
      const storedId = (id: string) => shown.get(canonical(id))?.venueId ?? canonical(id);
      const moved = storedId(venueId);
      let above = aboveVenueId && storedId(aboveVenueId);
      const below = belowVenueId && storedId(belowVenueId);
      const others = inOrder.filter((row) => row.band === band && row.venueId !== moved);
      const start = above ? others.findIndex((row) => row.venueId === above) : -1;
      const end = below ? others.findIndex((row) => row.venueId === below) : others.length;
      const between = others.slice(start + 1, Math.max(end, 0));
      // A neighbour that is gone, or a shown pub between the two, goes to the database as asked, and it refuses.
      if (between.length && (!above || start >= 0) && between.every((row) => hidden.includes(row))) above = between.at(-1)!.venueId;
      await stored.place(actor, moved, band, above, below);
    },
    async remove(actor, venueId) {
      const { canonical, shown, hidden } = await held(actor);
      const pub = canonical(venueId);
      const row = shown.get(pub);
      if (!row) return false;
      // The shown row goes last, so a failure part way never brings a hidden one back.
      for (const other of hidden) if (canonical(other.venueId) === pub) await stored.remove(actor, other.venueId);
      return stored.remove(actor, row.venueId);
    },
  };
}

export function socialPubRankingStore(): SocialPubRankingStore {
  return onePlacePerPub(selectStore(memorySocialPubRankingStore, supabaseSocialPubRankingStore));
}
