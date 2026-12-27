import { describe, expect, it } from "vitest";

type Actors = { ALICE: string; BOB: string; BEARER_ALICE: string; BEARER_BOB: string };
type Dependencies = {
  actors: Actors;
  truth(statement: string): string;
  request(path: string, options?: { bearer?: string; body?: Record<string, unknown>; method?: string }): Request;
};

const PUB = "venue-1yd70c7";
const URL = "/api/business/costs";
const LINE = { supplier: "Zed & Hart", product: "Zed stout", pack: "11 gal keg", quantity: 1, costPence: 16123, invoiceDate: "2026-12-03" };
type Costs = { draughtLossPercent: number; spiritMeasureMl: number; products: { lineId: string; packCostPence: number }[]; drinks: { field: string; product: { packCostPence: number } | null }[] };

/** Alice ran the pub. Bob runs it after her. Each row either wrote stays stored under their own account. */
export function pubCostsPermissionCases({ actors, truth, request }: Dependencies): void {
  const { ALICE, BOB } = actors;
  const runs = (account: string, state: "verified" | "revoked") => truth(`insert into public.venue_operators
    (account_id, venue_id, verification_state, evidence_kind, reviewed_at) values ('${account}', '${PUB}', '${state}', 'phone', now())
    on conflict (account_id, venue_id) do update set verification_state = excluded.verification_state`);

  describe("a pub's costs across a change of operator", () => {
    it("shows the later operator nothing the earlier one wrote, and gives it back if the earlier one returns", async () => {
      const { GET, POST, PATCH, DELETE } = await import("@/app/api/business/costs/route");
      const read = async (bearer: string) => {
        const response = await GET(request(`${URL}?venueId=${PUB}`, { bearer }));
        expect(response.status).toBe(200);
        const text = await response.text();
        return { text, costs: JSON.parse(text) as Costs };
      };
      const change = (bearer: string, method: string, body: Record<string, unknown>) =>
        (method === "POST" ? POST : method === "PATCH" ? PATCH : DELETE)(request(URL, { bearer, method, body: { venueId: PUB, ...body } }));
      const key = "zed stout|11 gal keg";

      runs(ALICE, "verified");
      const pint = (await read(actors.BEARER_ALICE)).costs.drinks.find((row) => row.field.endsWith(", pint"))!.field;
      expect((await change(actors.BEARER_ALICE, "POST", { lines: [LINE] })).status).toBe(201);
      for (const body of [{ field: pint, productKey: key }, { draughtLossPercent: 12 }, { spiritMeasureMl: 35 }]) {
        expect((await change(actors.BEARER_ALICE, "PATCH", body)).status).toBe(200);
      }
      const hers = (await read(actors.BEARER_ALICE)).costs;
      expect(hers).toMatchObject({ draughtLossPercent: 12, spiritMeasureMl: 35, products: [{ packCostPence: 16123 }] });

      runs(ALICE, "revoked");
      runs(BOB, "verified");
      expect((await GET(request(`${URL}?venueId=${PUB}`, { bearer: actors.BEARER_ALICE }))).status).toBe(403);
      const his = await read(actors.BEARER_BOB);
      expect(his.text).not.toMatch(/zed|16123/i);
      expect(his.costs).toMatchObject({ draughtLossPercent: 5, spiritMeasureMl: 25, products: [] });
      expect(his.costs.drinks.every((row) => row.product === null)).toBe(true);
      // He cannot link to, or remove, a cost he cannot see. The same invoice in his hands is his own row.
      expect((await change(actors.BEARER_BOB, "PATCH", { field: pint, productKey: key })).status).toBe(400);
      expect(await (await change(actors.BEARER_BOB, "DELETE", { id: hers.products[0]!.lineId })).json()).toEqual({ removed: false });
      expect((await change(actors.BEARER_BOB, "POST", { lines: [{ ...LINE, costPence: 17000 }] })).status).toBe(201);
      expect((await change(actors.BEARER_BOB, "PATCH", { field: pint, productKey: key })).status).toBe(200);
      expect((await read(actors.BEARER_BOB)).costs.products).toMatchObject([{ packCostPence: 17000 }]);
      expect(truth(`select count(*) from public.pub_cost_lines where venue_id = '${PUB}'`)).toBe("2");
      expect(truth(`select count(*) from public.pub_drink_costs where venue_id = '${PUB}'`)).toBe("2");

      // A wrong revoke destroys nothing. With both approved, the two share one pub.
      runs(BOB, "revoked");
      runs(ALICE, "verified");
      expect((await read(actors.BEARER_ALICE)).costs).toMatchObject({ draughtLossPercent: 12, spiritMeasureMl: 35, products: [{ lineId: hers.products[0]!.lineId, packCostPence: 16123 }] });
      runs(BOB, "verified");
      const shared = (await read(actors.BEARER_ALICE)).costs;
      // Both invoices carry one date, so the line saved last is the product's cost, and Bob's newer link is the pub's link.
      expect(shared.products).toMatchObject([{ packCostPence: 17000 }]);
      expect(shared.drinks.find((row) => row.field === pint)?.product).toMatchObject({ packCostPence: 17000 });
    });

    it("clears its rows", () => {
      for (const table of ["pub_cost_lines", "pub_drink_costs", "pub_cost_settings"]) truth(`delete from public.${table} where venue_id = '${PUB}'`);
      truth(`delete from public.venue_operators where venue_id = '${PUB}' and account_id in ('${ALICE}', '${BOB}')`);
    });
  });
}
