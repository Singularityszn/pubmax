// What a pub pays for its drinks and the profit on each, for its verified operator only.
//   GET    ?venueId=                               -> 200 BusinessCosts
//   POST   { venueId, lines }                      -> 201 { saved }   lines the operator confirmed
//   PATCH  { venueId, field, productKey | null }   -> 200 {}          the cost a drink uses
//   PATCH  { venueId, draughtLossPercent }         -> 200 {}
//   PATCH  { venueId, spiritMeasureMl }            -> 200 {}          25, 35 or 35.5
//   PATCH  { venueId, field, parts | null }        -> 200 {}          what goes into a mixed drink
//   DELETE { venueId, id }                         -> 200 { removed }
// Before migration 0332 is applied a read answers `ready: false` and a write answers 503 COSTS_NOT_READY.
// Before migration 0335 is applied a read answers `specsReady: false` and a write of ingredients answers 503 COSTS_NOT_READY.

import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { boundedJson } from "@/lib/boundedRequest.server";
import { businessCaller, operatedPub } from "@/lib/businessAccess.server";
import { readBusinessCosts } from "@/lib/businessCosts.server";
import { readBusinessPrices } from "@/lib/businessPrices.server";
import { log } from "@/lib/log";
import { londonDayKey } from "@/lib/londonHour";
import { isSpiritMeasureMl, MAX_DRAUGHT_LOSS_PERCENT } from "@/lib/packMaths";
import { cleanCostLine, cleanSpecParts, COST_LINES_MAX, costProducts, PACK_HINT, productKey, type CostLineInput } from "@/lib/pubCosts";
import { COST_LINES_HELD_MAX, costsNotReady, DRINK_LINKS_MAX, DRINK_SPECS_MAX, pubCostsStore, specsNotReady } from "@/lib/pubCostsStore";
import { assertServerEnv } from "@/lib/serverEnv";
import { cleanText } from "@/lib/textClean";

assertServerEnv();

const LINE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BODY_MAX_BYTES = 32 * 1024;
const FIELD_MAX = 60;

type Body = Record<string, unknown>;

function sameLine(a: CostLineInput, b: CostLineInput): boolean {
  return a.invoiceDate === b.invoiceDate && a.costPence === b.costPence && a.quantity === b.quantity
    && productKey(a.product, a.pack) === productKey(b.product, b.pack);
}

function failed(error: unknown, line: string): Response {
  if (costsNotReady(error) || specsNotReady(error)) return publicApiError("Costs are not ready yet.", "COSTS_NOT_READY", 503);
  log("error", "business.costs_failed", { error: error instanceof Error ? error.message : String(error) });
  return publicApiError(line, "STORE_UNAVAILABLE", 503, { retryable: true });
}

export async function GET(request: Request): Promise<Response> {
  const caller = await businessCaller(request, "business-costs", 30, { read: true });
  if (!caller.ok) return caller.response;
  const pub = await operatedPub(caller.accountId, new URL(request.url).searchParams.get("venueId"));
  if (!pub.ok) return pub.response;
  try {
    return jsonNoStore(await readBusinessCosts(pub.venueId));
  } catch (error) {
    return failed(error, "We could not load your costs just now.");
  }
}

async function change(request: Request, act: (venueId: string, body: Body, accountId: string) => Promise<Response>): Promise<Response> {
  const caller = await businessCaller(request, "business-costs-change", 30);
  if (!caller.ok) return caller.response;
  let body: Body;
  try {
    body = (await boundedJson(request, BODY_MAX_BYTES) ?? {}) as Body;
  } catch {
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }
  const pub = await operatedPub(caller.accountId, body.venueId);
  if (!pub.ok) return pub.response;
  try {
    return await act(pub.venueId, body, caller.accountId);
  } catch (error) {
    return failed(error, "That did not save. Try again.");
  }
}

export async function POST(request: Request): Promise<Response> {
  return change(request, async (venueId, { lines }, accountId) => {
    if (!Array.isArray(lines) || lines.length < 1 || lines.length > COST_LINES_MAX) {
      return publicApiError("Send the lines you checked.", "INVALID_REQUEST", 400);
    }
    const today = londonDayKey(Date.now());
    const clean = lines.map((line) => cleanCostLine(line, today));
    const bad = clean.indexOf(null);
    if (bad !== -1) return publicApiError(`Check line ${bad + 1}. ${PACK_HINT}`, "INVALID_COST_LINE", 400);
    // The same invoice sent twice is one invoice.
    const held = (await pubCostsStore().read(venueId)).lines;
    const fresh = clean.flatMap((line) => (line && !held.some((row) => sameLine(row, line)) ? [line] : []));
    if (fresh.length > 0 && !(await pubCostsStore().addLines(venueId, accountId, fresh))) {
      return publicApiError(`We keep ${COST_LINES_HELD_MAX} cost lines for a pub. Remove some first.`, "COST_LIST_FULL", 400);
    }
    return jsonNoStore({ saved: clean.length }, { status: 201 });
  });
}

/** A cost or a list of ingredients goes only on a drink the pub sells. Taking one off needs no such check. */
async function sold(venueId: string, drink: string): Promise<boolean> {
  return (await readBusinessPrices(venueId)).drinks.some((row) => row.field === drink);
}
const UNKNOWN_DRINK = () => publicApiError("Choose a drink from your list.", "UNKNOWN_DRINK", 400);

export async function PATCH(request: Request): Promise<Response> {
  return change(request, async (venueId, { field, productKey, draughtLossPercent, spiritMeasureMl, parts }, accountId) => {
    if (typeof draughtLossPercent === "number" && Number.isInteger(draughtLossPercent)
      && draughtLossPercent >= 0 && draughtLossPercent <= MAX_DRAUGHT_LOSS_PERCENT) {
      await pubCostsStore().setDraughtLoss(venueId, accountId, draughtLossPercent);
      return jsonNoStore({});
    }
    if (isSpiritMeasureMl(spiritMeasureMl)) {
      await pubCostsStore().setSpiritMeasure(venueId, accountId, spiritMeasureMl);
      return jsonNoStore({});
    }
    const drink = cleanText(field, FIELD_MAX);
    if (drink && drink === field && parts !== undefined) {
      const mixed = parts === null ? null : cleanSpecParts(parts);
      if (parts !== null && !mixed) return publicApiError("Give each ingredient a measure in ml.", "INVALID_INGREDIENTS", 400);
      const known = mixed ? costProducts((await pubCostsStore().read(venueId)).lines) : [];
      if (mixed?.some((part) => !known.some((row) => row.key === part.productKey))) {
        return publicApiError("Choose each ingredient from your invoices.", "UNKNOWN_COST", 400);
      }
      if (mixed && !(await sold(venueId, drink))) return UNKNOWN_DRINK();
      if (!(await pubCostsStore().setSpec(venueId, accountId, drink, mixed))) {
        return publicApiError(`We keep the ingredients of ${DRINK_SPECS_MAX} drinks for a pub. Take the ingredients off one first.`, "INGREDIENTS_FULL", 400);
      }
      return jsonNoStore({});
    }
    if (!drink || drink !== field || (productKey !== null && typeof productKey !== "string")) {
      return publicApiError("Choose a drink and its cost.", "INVALID_REQUEST", 400);
    }
    if (productKey !== null && !costProducts((await pubCostsStore().read(venueId)).lines).some((row) => row.key === productKey)) {
      return publicApiError("Choose a cost from your invoices.", "UNKNOWN_COST", 400);
    }
    if (productKey !== null && !(await sold(venueId, drink))) return UNKNOWN_DRINK();
    if (!(await pubCostsStore().linkDrink(venueId, accountId, drink, productKey))) {
      return publicApiError(`A pub links ${DRINK_LINKS_MAX} drinks to a cost. Take a cost off one first.`, "COST_LINKS_FULL", 400);
    }
    return jsonNoStore({});
  });
}

export async function DELETE(request: Request): Promise<Response> {
  return change(request, async (venueId, { id }) => typeof id === "string" && LINE_ID.test(id)
    ? jsonNoStore({ removed: await pubCostsStore().removeLine(venueId, id) })
    : publicApiError("Choose a cost.", "INVALID_REQUEST", 400));
}
