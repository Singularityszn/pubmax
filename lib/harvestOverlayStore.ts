import "server-only";

// Dual-backend store for folded UK harvest overlay rows. Identity is OSM id.
// Writes are idempotent upserts. Reads distinguish unknown from unavailable.
// The fold CLI is fail-loud; this store does not invent.

import { admin, createDualBackendStore, createFailSoftGuard } from "@/lib/storeBackend";
import { isSupabaseConfigured } from "@/lib/supabase";
import {
  canonicalOsmId,
  parseOverlayRow,
  type HarvestOverlayRow,
} from "@/lib/harvestFold";

const TABLE = "harvest_venue_overlays";
const STORE_TAG = "harvest-overlay";
const UPSERT_BATCH = 500;
// The pub page waits for this read, which only adds links and lore. The whole live page takes about 0.2 s.
const READ_TIMEOUT_MS = 500;
const ANY_ROW_HELD_MS = 10 * 60_000;

type HeldAnyRow = { at: number; anyRow: Promise<boolean> };
// On the process, because a build gives each page and route its own copy of this module.
const shared = globalThis as typeof globalThis & { __pubmaxHeldOverlayAnyRow?: HeldAnyRow | null };

type HarvestOverlayWriteOutcome = {
  written: number;
  failed?: true;
  failure?: string;
};

type HarvestOverlayRead =
  | { status: "ready"; overlay: HarvestOverlayRow | null }
  | { status: "degraded"; overlay: null };

export type HarvestOverlayStore = {
  upsertMany(rows: HarvestOverlayRow[]): Promise<HarvestOverlayWriteOutcome>;
  getByVenueId(venueId: string): Promise<HarvestOverlayRead>;
};

const memoryRows = new Map<string, HarvestOverlayRow>();

function remember(row: HarvestOverlayRow): void {
  memoryRows.set(row.osmId, row);
}

export function __resetHarvestOverlayStore(): void {
  memoryRows.clear();
  shared.__pubmaxHeldOverlayAnyRow = null;
}

const memoryHarvestOverlayStore: HarvestOverlayStore = {
  async upsertMany(rows) {
    for (const row of rows) remember(row);
    return { written: rows.length };
  },
  async getByVenueId(venueId) {
    const osmId = canonicalOsmId(venueId);
    if (!osmId) return { status: "ready", overlay: null };
    return { status: "ready", overlay: memoryRows.get(osmId) ?? null };
  },
};

const { guard } = createFailSoftGuard({ tag: STORE_TAG });

type OverlaySqlRow = {
  osm_id: string;
  osm_ref: string;
  website: string | null;
  menu_url: string | null;
  lore_text: string | null;
  lore_citations: unknown;
  sources: unknown;
  lore_match_name: string | null;
  lore_match_town: string | null;
};

function toSql(row: HarvestOverlayRow, foldedAt: string) {
  return {
    osm_id: row.osmId,
    osm_ref: row.osmRef,
    website: row.website,
    menu_url: row.menuUrl,
    lore_text: row.matchedLore?.text ?? null,
    lore_citations: row.matchedLore?.citations ?? [],
    sources: row.sources,
    lore_match_name: row.loreName ?? null,
    lore_match_town: row.loreTown ?? null,
    folded_at: foldedAt,
  };
}

function fromSql(row: OverlaySqlRow): HarvestOverlayRow | null {
  try {
    return parseOverlayRow({
      osmId: row.osm_id,
      website: row.website,
      menuUrl: row.menu_url,
      matchedLore:
        row.lore_text !== null
          ? { text: row.lore_text, citations: row.lore_citations }
          : null,
      name: row.lore_match_name,
      town: row.lore_match_town,
      sources: row.sources,
    });
  } catch {
    return null;
  }
}

async function readAnyRow(): Promise<boolean> {
  const { data, error } = await admin()
    .from(TABLE)
    .select("osm_id")
    .limit(1)
    .abortSignal(AbortSignal.timeout(READ_TIMEOUT_MS))
    .retry(false)
    .maybeSingle();
  if (error) throw error;
  return data !== null;
}

/** Whether the table holds any row, up to ten minutes old. A failed read is not held. */
function heldAnyRow(): Promise<boolean> {
  const held = shared.__pubmaxHeldOverlayAnyRow;
  if (held && Date.now() - held.at < ANY_ROW_HELD_MS) return held.anyRow;
  const mine = { at: Date.now(), anyRow: readAnyRow() };
  shared.__pubmaxHeldOverlayAnyRow = mine;
  mine.anyRow.catch(() => {
    if (shared.__pubmaxHeldOverlayAnyRow === mine) shared.__pubmaxHeldOverlayAnyRow = null;
  });
  return mine.anyRow;
}

const supabaseHarvestOverlayStore: HarvestOverlayStore = {
  async upsertMany(rows) {
    if (rows.length === 0) return { written: 0 };
    const foldedAt = new Date().toISOString();
    try {
      const client = admin();
      let written = 0;
      for (let i = 0; i < rows.length; i += UPSERT_BATCH) {
        const chunk = rows.slice(i, i + UPSERT_BATCH).map((row) => toSql(row, foldedAt));
        const { error } = await client.from(TABLE).upsert(chunk, { onConflict: "osm_id" });
        if (error) throw new Error(error.message);
        written += chunk.length;
      }
      return { written };
    } catch (error) {
      return {
        written: 0,
        failed: true,
        failure: error instanceof Error ? error.message : String(error),
      };
    } finally {
      // Also after a failure: earlier batches may already be stored.
      shared.__pubmaxHeldOverlayAnyRow = null;
    }
  },
  async getByVenueId(venueId) {
    const osmId = canonicalOsmId(venueId);
    if (!osmId) return { status: "ready", overlay: null };
    return guard({
      context: "read",
      run: async () => {
        if (!(await heldAnyRow())) return { status: "ready" as const, overlay: null };
        const { data, error } = await admin()
          .from(TABLE)
          .select("osm_id, osm_ref, website, menu_url, lore_text, lore_citations, sources, lore_match_name, lore_match_town")
          .eq("osm_id", osmId)
          .abortSignal(AbortSignal.timeout(READ_TIMEOUT_MS))
          .retry(false)
          .maybeSingle();
        if (error) throw error;
        if (!data) return { status: "ready" as const, overlay: null };
        const overlay = fromSql(data as OverlaySqlRow);
        if (!overlay) return { status: "degraded" as const, overlay: null };
        return { status: "ready" as const, overlay };
      },
      onError: () => ({ status: "degraded" as const, overlay: null }),
    });
  },
};

const getHarvestOverlayStore = createDualBackendStore(
  memoryHarvestOverlayStore,
  supabaseHarvestOverlayStore,
);

export function harvestOverlayStore(options?: { requireDurable?: boolean }): HarvestOverlayStore {
  if (options?.requireDurable && !isSupabaseConfigured()) {
    throw new Error("Supabase is required for non-dry harvest folds.");
  }
  return getHarvestOverlayStore();
}
