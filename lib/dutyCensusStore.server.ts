import "server-only";

import { dropWithdrawnAuthors } from "@/lib/accountPublicAccess.server";
import type { Provenance } from "@/lib/curation";
import { statedDrinkMeasure } from "@/lib/drinkMeasure";
import {
  countsTowardDutyCensus,
  DUTY_CENSUS_RISES_AT,
  DUTY_CENSUS_STARTS_AT,
  type DutyCensusDrop,
} from "@/lib/dutyCensus";
import type { DutyComparisonDrop } from "@/lib/dutyComparison";
import { listAllStoredPintDrops, type PintDropStatus } from "@/lib/pintDrops";
import { cleanVisibility } from "@/lib/pintDropShared";
import { PINT_DROPS_TABLE } from "@/lib/pintDropTable";
import { admin, selectStore } from "@/lib/storeBackend";

type DutyCensusStore = {
  count(): Promise<number>;
  observations(now: number): Promise<DutyComparisonDrop[]>;
};

const PAGE_ROWS = 1000;
const COUNT_COLUMNS = "id, handle, status, visibility, price_gbp, provenance, created_at";

async function* censusRows(columns: string, untilExclusive: string) {
  for (let offset = 0; ; offset += PAGE_ROWS) {
    const { data, error } = await admin()
      .from(PINT_DROPS_TABLE)
      .select(columns)
      .eq("status", "visible")
      .in("visibility", ["public", "anonymous"])
      .not("price_gbp", "is", null)
      .gte("created_at", DUTY_CENSUS_STARTS_AT)
      .lt("created_at", untilExclusive)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + PAGE_ROWS - 1);
    if (error) throw new Error(error.message);
    const page = (data ?? []) as unknown as Record<string, unknown>[];
    yield* page;
    if (page.length < PAGE_ROWS) return;
  }
}

function censusDrop(row: Record<string, unknown>): DutyCensusDrop {
  return {
    status: row.status as PintDropStatus,
    visibility: cleanVisibility(row.visibility),
    priceGbp: row.price_gbp == null ? null : Number(row.price_gbp),
    provenance: row.provenance as Provenance,
    createdAt: String(row.created_at),
  };
}

const memoryDutyCensusStore: DutyCensusStore = {
  async count() {
    const counted = listAllStoredPintDrops().filter(countsTowardDutyCensus);
    return (await dropWithdrawnAuthors(counted, (drop) => drop.handle)).length;
  },
  observations() {
    return dropWithdrawnAuthors(listAllStoredPintDrops(), (drop) => drop.handle);
  },
};

export const supabaseDutyCensusStore: DutyCensusStore = {
  async count() {
    const handles: string[] = [];
    for await (const row of censusRows(COUNT_COLUMNS, DUTY_CENSUS_RISES_AT)) {
      if (countsTowardDutyCensus(censusDrop(row))) handles.push(String(row.handle));
    }
    return (await dropWithdrawnAuthors(handles, (handle) => handle)).length;
  },
  async observations(now) {
    const columns = COUNT_COLUMNS + ", venue_id, drink, measure, measure_label, era";
    const drops: (DutyComparisonDrop & { handle: string })[] = [];
    for await (const row of censusRows(columns, new Date(now + 1).toISOString())) {
      const measure = statedDrinkMeasure(row.measure);
      if (!measure && row.measure != null) continue;
      if (typeof row.id !== "string" || typeof row.venue_id !== "string" ||
          typeof row.drink !== "string" || typeof row.handle !== "string" || !row.handle) continue;
      drops.push({
        ...censusDrop(row), id: row.id, venueId: row.venue_id, handle: row.handle,
        drink: row.drink, measure: measure ?? undefined,
        measureLabel: typeof row.measure_label === "string" ? row.measure_label : undefined,
        era: typeof row.era === "string" ? row.era : "",
      });
    }
    return dropWithdrawnAuthors(drops, (drop) => drop.handle);
  },
};

export function dutyCensusStore(): DutyCensusStore {
  return selectStore(memoryDutyCensusStore, supabaseDutyCensusStore);
}
