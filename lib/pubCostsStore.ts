// A pub's supplier costs - dual backend (process memory + Supabase, migration
// 0332). Browser roles hold no grant, so every read and write comes through a
// route that has checked the caller runs the pub.
//
// Every method THROWS on a hard failure, so a fault never reads as a pub with
// no costs. `costsNotReady` says when the throw means the tables are not there yet.

import "server-only";

import { randomUUID } from "crypto";

import { DEFAULT_DRAUGHT_LOSS_PERCENT } from "@/lib/packMaths";
import { cleanSpecParts, productKey, type CostLine, type CostLineInput, type DrinkCostLink, type DrinkSpec, type SpecPart } from "@/lib/pubCosts";
import { admin, createDualBackendStore, missingTables, whereVenueIdIn } from "@/lib/storeBackend";
import { storedVenueIds } from "@/lib/venueAliases";

/** Newest lines one read holds: about three years of a weekly invoice. */
const LINES_MAX = 3000;
/** PostgREST answers at most this many rows, whatever limit a query asks for. */
const LINES_PAGE = 1000;

/** `specs` is null until migration 0334 is applied. */
type PubCosts = { lines: CostLine[]; links: DrinkCostLink[]; specs: DrinkSpec[] | null; draughtLossPercent: number };

export type PubCostsStore = {
  /** Lines come newest invoice first. */
  read(venueId: string): Promise<PubCosts>;
  addLines(venueId: string, lines: readonly CostLineInput[]): Promise<void>;
  /** False when this pub holds no such line. */
  removeLine(venueId: string, id: string): Promise<boolean>;
  /** Null takes the cost off the drink. */
  linkDrink(venueId: string, field: string, productKey: string | null): Promise<void>;
  setDraughtLoss(venueId: string, percent: number): Promise<void>;
  /** Null takes the ingredients off the drink. */
  setSpec(venueId: string, field: string, parts: readonly SpecPart[] | null): Promise<void>;
};

/** True when a store error means migration 0332 is not applied yet. */
export const costsNotReady = missingTables("pub_cost_lines", "pub_drink_costs", "pub_cost_settings");
/** True when a store error means migration 0334 is not applied yet. */
export const specsNotReady = missingTables("pub_drink_specs");

// ── Memory ───────────────────────────────────────────────────────────────────
const held = {
  lines: [] as (CostLine & { venueId: string; at: number })[],
  links: [] as (DrinkCostLink & { venueId: string })[],
  specs: [] as (DrinkSpec & { venueId: string })[],
  loss: new Map<string, number>(),
};
let clock = 0;

const memoryStore: PubCostsStore = {
  async read(venueId) {
    const ids = await storedVenueIds(venueId);
    return {
      lines: held.lines.filter((row) => ids.includes(row.venueId))
        .sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate) || b.at - a.at)
        .map(({ id, supplier, product, pack, quantity, costPence, invoiceDate }) => ({ id, supplier, product, pack, quantity, costPence, invoiceDate })),
      links: held.links.filter((row) => ids.includes(row.venueId)).map(({ field, productKey: key }) => ({ field, productKey: key })),
      specs: held.specs.filter((row) => ids.includes(row.venueId)).map(({ field, parts }) => ({ field, parts })),
      draughtLossPercent: ids.map((id) => held.loss.get(id)).find((loss) => loss !== undefined) ?? DEFAULT_DRAUGHT_LOSS_PERCENT,
    };
  },
  async addLines(venueId, lines) {
    for (const line of lines) held.lines.push({ ...line, id: randomUUID(), venueId, at: clock += 1 });
  },
  async removeLine(venueId, id) {
    const ids = await storedVenueIds(venueId);
    const before = held.lines.length;
    held.lines = held.lines.filter((row) => row.id !== id || !ids.includes(row.venueId));
    return held.lines.length < before;
  },
  async linkDrink(venueId, field, key) {
    const ids = await storedVenueIds(venueId);
    held.links = held.links.filter((row) => row.field !== field || !ids.includes(row.venueId));
    if (key !== null) held.links.push({ venueId, field, productKey: key });
  },
  async setDraughtLoss(venueId, percent) {
    held.loss.set(venueId, percent);
  },
  async setSpec(venueId, field, parts) {
    const ids = await storedVenueIds(venueId);
    held.specs = held.specs.filter((row) => row.field !== field || !ids.includes(row.venueId));
    if (parts !== null) held.specs.push({ venueId, field, parts: [...parts] });
  },
};

// ── Supabase ─────────────────────────────────────────────────────────────────
function rows<T>({ data, error }: { data: T[] | null; error: { message: string } | null }): T[] {
  if (error) throw new Error(error.message);
  return data ?? [];
}
function done({ error }: { error: { message: string } | null }): void {
  if (error) throw new Error(error.message);
}

async function newestLines(ids: readonly string[]) {
  const found = [];
  for (let from = 0; from < LINES_MAX; from += LINES_PAGE) {
    const page = rows(await whereVenueIdIn(admin().from("pub_cost_lines").select("id,supplier,product,pack,quantity,cost_pence,invoice_date"), ids)
      .order("invoice_date", { ascending: false }).order("created_at", { ascending: false }).order("id").range(from, from + LINES_PAGE - 1));
    found.push(...page);
    if (page.length < LINES_PAGE) break;
  }
  return found;
}

const durableStore: PubCostsStore = {
  async read(venueId) {
    const ids = await storedVenueIds(venueId);
    // A row under the pub's current id wins over one under a former id.
    const currentFirst = <R extends { venue_id: string }>(found: R[]) =>
      [...found].sort((a, b) => ids.indexOf(a.venue_id) - ids.indexOf(b.venue_id));
    const [lines, links, settings, specs] = await Promise.all([
      newestLines(ids),
      whereVenueIdIn(admin().from("pub_drink_costs").select("venue_id,field,product_key"), ids),
      whereVenueIdIn(admin().from("pub_cost_settings").select("venue_id,draught_loss_percent"), ids),
      whereVenueIdIn(admin().from("pub_drink_specs").select("venue_id,field,parts"), ids),
    ]);
    // Before 0334 the ingredients read as absent. Any other fault throws, like the rest of this read.
    const noSpecs = specs.error !== null && specsNotReady(new Error(specs.error.message));
    const mixed = new Map<string, SpecPart[]>();
    for (const row of noSpecs ? [] : currentFirst(rows(specs))) {
      const parts = cleanSpecParts(row.parts);
      if (parts && !mixed.has(row.field)) mixed.set(row.field, parts);
    }
    const linked = new Map<string, string>();
    for (const row of currentFirst(rows(links))) if (!linked.has(row.field)) linked.set(row.field, row.product_key);
    return {
      lines: lines.map((row) => ({
        id: row.id, supplier: row.supplier, product: row.product, pack: row.pack,
        quantity: row.quantity, costPence: row.cost_pence, invoiceDate: row.invoice_date,
      })),
      links: [...linked].map(([field, key]) => ({ field, productKey: key })),
      specs: noSpecs ? null : [...mixed].map(([field, parts]) => ({ field, parts })),
      draughtLossPercent: currentFirst(rows(settings))[0]?.draught_loss_percent ?? DEFAULT_DRAUGHT_LOSS_PERCENT,
    };
  },
  async addLines(venueId, lines) {
    done(await admin().from("pub_cost_lines").insert(lines.map((line) => ({
      venue_id: venueId, supplier: line.supplier, product: line.product, pack: line.pack,
      product_key: productKey(line.product, line.pack), quantity: line.quantity,
      cost_pence: line.costPence, invoice_date: line.invoiceDate,
    }))));
  },
  async removeLine(venueId, id) {
    return rows(await whereVenueIdIn(admin().from("pub_cost_lines").delete().eq("id", id), await storedVenueIds(venueId)).select("id")).length > 0;
  },
  async linkDrink(venueId, field, key) {
    if (key === null) {
      done(await whereVenueIdIn(admin().from("pub_drink_costs").delete().eq("field", field), await storedVenueIds(venueId)));
      return;
    }
    done(await admin().from("pub_drink_costs").upsert({ venue_id: venueId, field, product_key: key }, { onConflict: "venue_id,field" }));
  },
  async setDraughtLoss(venueId, percent) {
    done(await admin().from("pub_cost_settings").upsert({ venue_id: venueId, draught_loss_percent: percent }, { onConflict: "venue_id" }));
  },
  async setSpec(venueId, field, parts) {
    if (parts === null) {
      done(await whereVenueIdIn(admin().from("pub_drink_specs").delete().eq("field", field), await storedVenueIds(venueId)));
      return;
    }
    done(await admin().from("pub_drink_specs").upsert(
      { venue_id: venueId, field, parts: parts.map((part) => ({ productKey: part.productKey, ml: part.ml })), updated_at: new Date().toISOString() },
      { onConflict: "venue_id,field" },
    ));
  },
};

export const pubCostsStore = createDualBackendStore(memoryStore, durableStore);

export function __resetPubCosts(): void {
  held.lines = [];
  held.links = [];
  held.specs = [];
  held.loss.clear();
}
