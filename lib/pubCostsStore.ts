// A pub's supplier costs - dual backend (process memory + Supabase, migration
// 0332). Browser roles hold no grant, so every read and write comes through a
// route that has checked the caller runs the pub.
//
// A read answers only rows written by the pub's verified operators right now
// (lib/pubRows.server.ts), so a later operator never reads an earlier one's costs.
//
// Every method THROWS on a hard failure, so a fault never reads as a pub with
// no costs. `costsNotReady` says when the throw means the tables are not there yet.

import "server-only";

import { randomUUID } from "crypto";

import { DEFAULT_DRAUGHT_LOSS_PERCENT, isSpiritMeasureMl, type SpiritMeasureMl } from "@/lib/packMaths";
import { productKey, type CostLine, type CostLineInput, type DrinkCostLink } from "@/lib/pubCosts";
import { everyRow, pubRows, visible, type PubRows } from "@/lib/pubRows.server";
import { admin, createDualBackendStore, missingTables } from "@/lib/storeBackend";

/** The most confirmed lines a pub holds: about three years of a weekly invoice. A full list refuses a new line, so a read never leaves an old one out. */
export const COST_LINES_HELD_MAX = 3000;
/** The most drinks a pub links to a cost. */
export const DRINK_LINKS_MAX = 500;

/** `spiritMeasureMl` is null until the pub chooses one. */
type PubCosts = { lines: CostLine[]; links: DrinkCostLink[]; draughtLossPercent: number; spiritMeasureMl: SpiritMeasureMl | null };
type Settings = { draughtLossPercent: number | null; spiritMeasureMl: SpiritMeasureMl | null };

export type PubCostsStore = {
  /** Lines come newest invoice first. */
  read(venueId: string): Promise<PubCosts>;
  /** False when the lines would take the pub past COST_LINES_HELD_MAX. It adds none of them then. */
  addLines(venueId: string, accountId: string, lines: readonly CostLineInput[]): Promise<boolean>;
  /** False when this pub holds no such line. */
  removeLine(venueId: string, id: string): Promise<boolean>;
  /** Null takes the cost off the drink. False when the pub already links DRINK_LINKS_MAX other drinks. */
  linkDrink(venueId: string, accountId: string, field: string, productKey: string | null): Promise<boolean>;
  setDraughtLoss(venueId: string, accountId: string, percent: number): Promise<void>;
  setSpiritMeasure(venueId: string, accountId: string, ml: SpiritMeasureMl): Promise<void>;
};

/** True when a store error means migration 0332 is not applied yet. */
export const costsNotReady = missingTables("pub_cost_lines", "pub_drink_costs", "pub_cost_settings");

// ── Memory ───────────────────────────────────────────────────────────────────
type Held = { venueId: string; writtenBy: string; at: number };
const held = {
  lines: [] as (CostLine & Held)[],
  links: [] as (DrinkCostLink & Held)[],
  settings: [] as (Settings & Held)[],
};
let clock = 0;

async function seenBy(venueId: string): Promise<(row: Held) => boolean> {
  const { ids, writers } = await pubRows(venueId);
  return (row) => ids.includes(row.venueId) && writers.includes(row.writtenBy);
}
const newestFirst = (a: Held, b: Held) => b.at - a.at;

async function setHeld(venueId: string, accountId: string, change: Partial<Settings>): Promise<void> {
  const seen = await seenBy(venueId);
  const now = held.settings.filter(seen).sort(newestFirst)[0];
  held.settings = held.settings.filter((row) => row.venueId !== venueId || row.writtenBy !== accountId);
  held.settings.push({
    draughtLossPercent: now?.draughtLossPercent ?? null, spiritMeasureMl: now?.spiritMeasureMl ?? null, ...change,
    venueId, writtenBy: accountId, at: clock += 1,
  });
}

const memoryStore: PubCostsStore = {
  async read(venueId) {
    const seen = await seenBy(venueId);
    const linked = new Map<string, string>();
    for (const row of held.links.filter(seen).sort(newestFirst)) if (!linked.has(row.field)) linked.set(row.field, row.productKey);
    const settings = held.settings.filter(seen).sort(newestFirst)[0];
    return {
      lines: held.lines.filter(seen)
        .sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate) || b.at - a.at)
        .map(({ id, supplier, product, pack, quantity, costPence, invoiceDate }) => ({ id, supplier, product, pack, quantity, costPence, invoiceDate })),
      links: [...linked].map(([field, key]) => ({ field, productKey: key })),
      draughtLossPercent: settings?.draughtLossPercent ?? DEFAULT_DRAUGHT_LOSS_PERCENT,
      spiritMeasureMl: settings?.spiritMeasureMl ?? null,
    };
  },
  async addLines(venueId, accountId, lines) {
    if (held.lines.filter(await seenBy(venueId)).length + lines.length > COST_LINES_HELD_MAX) return false;
    for (const line of lines) held.lines.push({ ...line, id: randomUUID(), venueId, writtenBy: accountId, at: clock += 1 });
    return true;
  },
  async removeLine(venueId, id) {
    const seen = await seenBy(venueId);
    const before = held.lines.length;
    held.lines = held.lines.filter((row) => row.id !== id || !seen(row));
    return held.lines.length < before;
  },
  async linkDrink(venueId, accountId, field, key) {
    const seen = await seenBy(venueId);
    if (key === null) {
      held.links = held.links.filter((row) => row.field !== field || !seen(row));
      return true;
    }
    const fields = new Set(held.links.filter(seen).map((row) => row.field));
    if (!fields.has(field) && fields.size >= DRINK_LINKS_MAX) return false;
    held.links = held.links.filter((row) => row.field !== field || row.venueId !== venueId || row.writtenBy !== accountId);
    held.links.push({ venueId, writtenBy: accountId, field, productKey: key, at: clock += 1 });
    return true;
  },
  setDraughtLoss: (venueId, accountId, percent) => setHeld(venueId, accountId, { draughtLossPercent: percent }),
  setSpiritMeasure: (venueId, accountId, ml) => setHeld(venueId, accountId, { spiritMeasureMl: ml }),
};

// ── Supabase ─────────────────────────────────────────────────────────────────
function rows<T>({ data, error }: { data: T[] | null; error: { message: string } | null }): T[] {
  if (error) throw new Error(error.message);
  return data ?? [];
}
function done({ error }: { error: { message: string } | null }): void {
  if (error) throw new Error(error.message);
}

async function readSettings(pub: PubRows): Promise<Settings> {
  const newest = rows(await visible(admin().from("pub_cost_settings").select("draught_loss_percent,spirit_measure_ml"), pub)
    .order("written_at", { ascending: false }).limit(1))[0];
  const measure = Number(newest?.spirit_measure_ml);
  return { draughtLossPercent: newest?.draught_loss_percent ?? null, spiritMeasureMl: isSpiritMeasureMl(measure) ? measure : null };
}

/** The newest visible row is the pub's settings, so a write carries the other setting with it. */
async function setDurable(venueId: string, accountId: string, change: Partial<Settings>): Promise<void> {
  const now = { ...await readSettings(await pubRows(venueId)), ...change };
  done(await admin().from("pub_cost_settings").upsert({
    venue_id: venueId, written_by: accountId, written_at: new Date().toISOString(),
    draught_loss_percent: now.draughtLossPercent, spirit_measure_ml: now.spiritMeasureMl,
  }, { onConflict: "venue_id,written_by" }));
}

const durableStore: PubCostsStore = {
  async read(venueId) {
    const pub = await pubRows(venueId);
    const [lines, links, settings] = await Promise.all([
      everyRow((from, to) => visible(admin().from("pub_cost_lines").select("id,supplier,product,pack,quantity,cost_pence,invoice_date"), pub)
        .order("invoice_date", { ascending: false }).order("created_at", { ascending: false }).order("id").range(from, to)),
      everyRow((from, to) => visible(admin().from("pub_drink_costs").select("venue_id,field,product_key,written_by"), pub)
        .order("written_at", { ascending: false }).order("venue_id").order("field").order("written_by").range(from, to)),
      readSettings(pub),
    ]);
    // A link under the pub's current id wins over one under a former id. Within one id the newest wins.
    const linked = new Map<string, string>();
    for (const row of [...links].sort((a, b) => pub.ids.indexOf(a.venue_id) - pub.ids.indexOf(b.venue_id))) {
      if (!linked.has(row.field)) linked.set(row.field, row.product_key);
    }
    return {
      lines: lines.map((row) => ({
        id: row.id, supplier: row.supplier, product: row.product, pack: row.pack,
        quantity: row.quantity, costPence: row.cost_pence, invoiceDate: row.invoice_date,
      })),
      links: [...linked].map(([field, key]) => ({ field, productKey: key })),
      draughtLossPercent: settings.draughtLossPercent ?? DEFAULT_DRAUGHT_LOSS_PERCENT,
      spiritMeasureMl: settings.spiritMeasureMl,
    };
  },
  async addLines(venueId, accountId, lines) {
    const { count, error } = await visible(admin().from("pub_cost_lines").select("id", { count: "exact", head: true }), await pubRows(venueId));
    if (error || count === null) throw new Error(error?.message ?? "no count of cost lines");
    if (count + lines.length > COST_LINES_HELD_MAX) return false;
    done(await admin().from("pub_cost_lines").insert(lines.map((line) => ({
      venue_id: venueId, written_by: accountId, supplier: line.supplier, product: line.product, pack: line.pack,
      product_key: productKey(line.product, line.pack), quantity: line.quantity,
      cost_pence: line.costPence, invoice_date: line.invoiceDate,
    }))));
    return true;
  },
  async removeLine(venueId, id) {
    return rows(await visible(admin().from("pub_cost_lines").delete().eq("id", id), await pubRows(venueId)).select("id")).length > 0;
  },
  async linkDrink(venueId, accountId, field, key) {
    const pub = await pubRows(venueId);
    if (key === null) {
      done(await visible(admin().from("pub_drink_costs").delete().eq("field", field), pub));
      return true;
    }
    const fields = new Set((await everyRow((from, to) => visible(admin().from("pub_drink_costs").select("field,venue_id,written_by"), pub)
      .order("venue_id").order("field").order("written_by").range(from, to))).map((row) => row.field));
    if (!fields.has(field) && fields.size >= DRINK_LINKS_MAX) return false;
    done(await admin().from("pub_drink_costs").upsert(
      { venue_id: venueId, written_by: accountId, field, product_key: key, written_at: new Date().toISOString() },
      { onConflict: "venue_id,field,written_by" },
    ));
    return true;
  },
  setDraughtLoss: (venueId, accountId, percent) => setDurable(venueId, accountId, { draughtLossPercent: percent }),
  setSpiritMeasure: (venueId, accountId, ml) => setDurable(venueId, accountId, { spiritMeasureMl: ml }),
};

export const pubCostsStore = createDualBackendStore(memoryStore, durableStore);

export function __resetPubCosts(): void {
  held.lines = [];
  held.links = [];
  held.settings = [];
}
