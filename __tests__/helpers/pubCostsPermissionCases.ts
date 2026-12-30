import { describe, expect, it, vi } from "vitest";

type Actors = { ALICE: string; BOB: string; BEARER_ALICE: string; BEARER_BOB: string };
type Dependencies = {
  actors: Actors;
  truth(statement: string): string;
  request(path: string, options?: { bearer?: string; body?: Record<string, unknown>; method?: string }): Request;
};

const PUB = "venue-1yd70c7";
const URL = "/api/business/costs";
const LINE = { supplier: "Zed & Hart", product: "Zed stout", pack: "11 gal keg", quantity: 1, costPence: 16123, invoiceDate: "2026-12-03" };
type Costs = { draughtLossPercent: number; spiritMeasureMl: number; products: { lineId: string; packCostPence: number }[]; drinks: { field: string; product: { packCostPence: number } | null; parts: { productKey: string; ml: number }[] | null }[] };

/** Alice ran the pub. Bob runs it after her. Each row either wrote stays stored under their own account. */
export function pubCostsPermissionCases({ actors, truth, request }: Dependencies): void {
  const { ALICE, BOB } = actors;
  const runs = (account: string, state: "verified" | "revoked") => truth(`insert into public.venue_operators
    (account_id, venue_id, verification_state, evidence_kind, reviewed_at) values ('${account}', '${PUB}', '${state}', 'phone', now())
    on conflict (account_id, venue_id) do update set verification_state = excluded.verification_state`);

  it("a staff invitation opens a shift without exposing a pub's costs, and removal closes it", async () => {
    const pubs = await import("@/app/api/business/pubs/route");
    const costs = await import("@/app/api/business/costs/route");
    const tabs = await import("@/app/api/business/tabs/route");
    const orders = await import("@/app/api/business/orders/route");
    const day = await import("@/app/api/business/day/route");
    const tables = await import("@/app/api/table-requests/route");
    const team = "/api/business/pubs";
    const change = (bearer: string, body: Record<string, unknown>) => pubs.POST(request(team, { bearer, body: { venueId: PUB, ...body } }));
    const tabPath = `/api/business/tabs?venueId=${PUB}`;
    runs(ALICE, "verified");
    expect((await change(actors.BEARER_ALICE, { action: "invite", role: "bartender", handle: "bobpm" })).status).toBe(200);
    const roster = await pubs.GET(request(`${team}?staff=${PUB}`, { bearer: actors.BEARER_ALICE }));
    const { members } = await roster.json();
    expect(members).toEqual([{ id: expect.any(String), handle: "bobpm", role: "bartender", accepted: false }]);
    const id = members[0].id;
    const asStaff = (body?: Record<string, unknown>) => {
      const req = request(tabPath, { bearer: actors.BEARER_BOB, body });
      req.headers.set("x-pub-shift", id);
      return req;
    };
    const shifts = await (await pubs.GET(request(team, { bearer: actors.BEARER_BOB }))).json();
    expect(shifts.shifts).toContainEqual(expect.objectContaining({ id, venueId: PUB, accepted: false }));
    expect((await tabs.GET(asStaff())).status).toBe(403);
    expect((await change(actors.BEARER_BOB, { action: "accept", id })).status).toBe(200);
    expect((await tabs.GET(request(tabPath, { bearer: actors.BEARER_BOB }))).status).toBe(403);
    expect((await tabs.GET(asStaff())).status).toBe(200);
    for (const get of [costs.GET, orders.GET, day.GET, tables.GET]) expect((await get(asStaff())).status).toBe(403);
    const open = await tabs.POST(asStaff({ venueId: PUB, key: crypto.randomUUID(), label: "Snug" }));
    expect(open.status).toBe(201);
    expect((await change(actors.BEARER_ALICE, { action: "remove", id })).status).toBe(200);
    expect((await tabs.GET(asStaff())).status).toBe(403);
    truth(`delete from public.pub_tabs where venue_id='${PUB}'`);
  });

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
      const listed = (await read(actors.BEARER_ALICE)).costs.drinks;
      const pint = listed.find((row) => row.field.endsWith(", pint"))!.field;
      const mixed = { field: listed.find((row) => row.field !== pint)!.field, parts: [{ productKey: key, ml: 284 }] };
      expect((await change(actors.BEARER_ALICE, "POST", { lines: [LINE] })).status).toBe(201);
      for (const body of [{ field: pint, productKey: key }, { draughtLossPercent: 12 }, { spiritMeasureMl: 35 }, mixed]) {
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
      expect(his.costs.drinks.every((row) => row.product === null && row.parts === null)).toBe(true);
      // He cannot link to, write a recipe from, or remove, a cost he cannot see. The same invoice in his hands is his own row.
      expect((await change(actors.BEARER_BOB, "PATCH", { field: pint, productKey: key })).status).toBe(400);
      expect((await change(actors.BEARER_BOB, "PATCH", mixed)).status).toBe(400);
      expect((await change(actors.BEARER_BOB, "PATCH", { field: mixed.field, parts: null })).status).toBe(200);
      expect(await (await change(actors.BEARER_BOB, "DELETE", { id: hers.products[0]!.lineId })).json()).toEqual({ removed: false });
      expect((await change(actors.BEARER_BOB, "POST", { lines: [{ ...LINE, costPence: 17000 }] })).status).toBe(201);
      expect((await change(actors.BEARER_BOB, "PATCH", { field: pint, productKey: key })).status).toBe(200);
      expect((await read(actors.BEARER_BOB)).costs.products).toMatchObject([{ packCostPence: 17000 }]);
      expect(truth(`select count(*) from public.pub_cost_lines where venue_id = '${PUB}'`)).toBe("2");
      expect(truth(`select count(*) from public.pub_drink_costs where venue_id = '${PUB}'`)).toBe("2");
      expect((await change(actors.BEARER_BOB, "PATCH", { ...mixed, parts: [{ productKey: key, ml: 100 }] })).status).toBe(200);
      expect(truth(`select count(*) from public.pub_drink_specs where venue_id = '${PUB}'`)).toBe("2");

      // A wrong revoke destroys nothing. With both approved, the two share one pub.
      runs(BOB, "revoked");
      runs(ALICE, "verified");
      const back = (await read(actors.BEARER_ALICE)).costs;
      expect(back).toMatchObject({ draughtLossPercent: 12, spiritMeasureMl: 35, products: [{ lineId: hers.products[0]!.lineId, packCostPence: 16123 }] });
      expect(back.drinks.find((row) => row.field === mixed.field)?.parts).toEqual(mixed.parts);
      runs(BOB, "verified");
      const shared = (await read(actors.BEARER_ALICE)).costs;
      // Both invoices carry one date, so the line saved last is the product's cost, and Bob's newer link is the pub's link.
      expect(shared.products).toMatchObject([{ packCostPence: 17000 }]);
      expect(shared.drinks.find((row) => row.field === pint)?.product).toMatchObject({ packCostPence: 17000 });

      truth(`insert into public.pub_drink_specs (venue_id, field, parts, written_by)
        select '${PUB}', 'Test drink ' || n, '[{"productKey":"zed stout|11 gal keg","ml":25}]'::jsonb, '${ALICE}'
        from generate_series(1,498) n`);
      const { pubCostsStore } = await import("@/lib/pubCostsStore");
      const saved = await Promise.all([ALICE, BOB].map((writer, i) =>
        pubCostsStore().setSpec(PUB, writer, "Last drink " + i, mixed.parts)));
      expect(saved.filter(Boolean)).toHaveLength(1);
      expect(truth(`select count(distinct field) from public.pub_drink_specs where venue_id = '${PUB}'`)).toBe("500");
    });

    it("shows the later operator none of the earlier operator's stock list or its moves, and holds the list at its limit under two requests at once", async () => {
      const { GET, POST, PATCH, DELETE } = await import("@/app/api/business/stock/route");
      const stock = "/api/business/stock";
      const read = async (bearer: string) => {
        const response = await GET(request(`${stock}?venueId=${PUB}`, { bearer }));
        expect(response.status).toBe(200);
        const text = await response.text();
        return { text, lines: (JSON.parse(text) as { lines: { id: string; name: string; countTenths: number | null; onHandTenths: number | null }[] }).lines };
      };
      const moves = (bearer: string, id: string) => GET(request(`${stock}?venueId=${PUB}&line=${id}`, { bearer }));
      const change = (bearer: string, method: string, body: Record<string, unknown>) =>
        (method === "POST" ? POST : method === "PATCH" ? PATCH : DELETE)(request(stock, { bearer, method, body: { venueId: PUB, ...body } }));
      const line = (name: string) => ({ name, supplier: "Zed & Hart", pack: "11 gal keg", parTenths: 20, tied: false });

      runs(BOB, "revoked");
      runs(ALICE, "verified");
      expect((await change(actors.BEARER_ALICE, "POST", { line: line("Zed stout") })).status).toBe(201);
      const hers = (await read(actors.BEARER_ALICE)).lines;
      expect((await change(actors.BEARER_ALICE, "PATCH", { id: hers[0]!.id, key: "zed stout|11 gal keg", countTenths: 14 })).status).toBe(200);
      // A delivery and waste change what her line holds, and each is one row that nobody changes after.
      const drop = { id: hers[0]!.id, key: "zed stout|11 gal keg", move: { kind: "delivery", tenths: 20, note: "Zed drop", key: "zed-drop-0001" } };
      expect((await change(actors.BEARER_ALICE, "POST", drop)).status).toBe(201);
      // The same attempt sent again answers the same and is booked once.
      expect((await change(actors.BEARER_ALICE, "POST", drop)).status).toBe(201);
      expect((await change(actors.BEARER_ALICE, "POST", { id: hers[0]!.id, key: "zed stout|11 gal keg", move: { kind: "waste", tenths: 5, key: "zed-waste-0001" } })).status).toBe(201);
      expect((await read(actors.BEARER_ALICE)).lines).toMatchObject([{ countTenths: 14, onHandTenths: 29 }]);
      expect(((await (await moves(actors.BEARER_ALICE, hers[0]!.id)).json()) as { moves: { kind: string; tenths: number }[] }).moves
        .map((move) => `${move.kind}:${move.tenths}`)).toEqual(["waste:-5", "delivery:20", "count:14"]);
      // A count made on the figure from before the delivery is refused, and the answer holds the line as it is now.
      const stale = await change(actors.BEARER_ALICE, "PATCH", { id: hers[0]!.id, key: "zed stout|11 gal keg", countTenths: 15, seen: 0 });
      expect(stale.status).toBe(409);
      expect(await stale.json()).toMatchObject({ code: "STOCK_CHANGED", details: { line: { id: hers[0]!.id, countTenths: 14, onHandTenths: 29 } } });

      // A second member of staff counts her line and records waste, then leaves. The count and the waste stand.
      runs(BOB, "verified");
      expect((await change(actors.BEARER_BOB, "PATCH", { id: hers[0]!.id, key: "zed stout|11 gal keg", countTenths: 30 })).status).toBe(200);
      expect((await change(actors.BEARER_BOB, "POST", { id: hers[0]!.id, key: "zed stout|11 gal keg", move: { kind: "waste", tenths: 5, key: "zed-waste-0002" } })).status).toBe(201);
      runs(BOB, "revoked");
      expect((await read(actors.BEARER_ALICE)).lines).toMatchObject([{ countTenths: 30, onHandTenths: 25 }]);
      // She keeps the line, so she reads its whole record with his entries. No entry says who recorded it.
      const record = await (await moves(actors.BEARER_ALICE, hers[0]!.id)).text();
      expect((JSON.parse(record) as { moves: { kind: string; tenths: number }[] }).moves.slice(0, 2).map((move) => `${move.kind}:${move.tenths}`)).toEqual(["waste:-5", "count:30"]);
      expect(record).not.toContain(BOB);
      expect(record).not.toContain(ALICE);

      runs(ALICE, "revoked");
      runs(BOB, "verified");
      const his = await read(actors.BEARER_BOB);
      expect(his.text).not.toMatch(/zed/i);
      expect(his.lines).toEqual([]);
      expect((await change(actors.BEARER_BOB, "PATCH", { id: hers[0]!.id, key: "zed stout|11 gal keg", countTenths: 0 })).status).toBe(400);
      expect(await (await change(actors.BEARER_BOB, "DELETE", { id: hers[0]!.id })).json()).toEqual({ removed: false });
      expect((await change(actors.BEARER_BOB, "POST", { id: hers[0]!.id, key: "zed stout|11 gal keg", move: { kind: "delivery", tenths: 20, key: "zed-drop-0002" } })).status).toBe(400);
      expect((await moves(actors.BEARER_BOB, hers[0]!.id)).status).toBe(400);
      // The same product is his own line. It does not answer as one the pub already holds.
      expect((await change(actors.BEARER_BOB, "POST", { line: line("Zed stout") })).status).toBe(201);
      expect((await change(actors.BEARER_BOB, "POST", { line: line("zed STOUT") })).status).toBe(409);
      // His line of the same product holds none of her moves, and his count does not move hers.
      const own = (await read(actors.BEARER_BOB)).lines[0]!;
      const seen = await (await moves(actors.BEARER_BOB, own.id)).text();
      expect(seen).not.toMatch(/zed/i);
      expect(JSON.parse(seen)).toEqual({ ready: true, moves: [] });
      expect((await change(actors.BEARER_BOB, "PATCH", { id: own.id, key: "zed stout|11 gal keg", countTenths: 3 })).status).toBe(200);
      expect((await read(actors.BEARER_BOB)).lines).toMatchObject([{ countTenths: 3, onHandTenths: 3 }]);
      expect(truth(`select string_agg(m.kind || ':' || m.written_by, ',' order by m.seq) from public.pub_stock_moves m
        join public.pub_stock_lines s on s.id = m.line_id where s.venue_id = '${PUB}'`))
        .toBe(`count:${ALICE},delivery:${ALICE},waste:${ALICE},count:${BOB},waste:${BOB},count:${BOB}`);
      expect(truth(`select count(*) from public.pub_stock_lines where venue_id = '${PUB}'`)).toBe("2");

      // 148 more fill his list to 149. Two requests at once then ask for the last place, and one of them gets it.
      truth(`select count(*) from public.add_pub_stock_lines('${PUB}', array['${PUB}'], array['${BOB}']::uuid[], '${BOB}',
        (select jsonb_agg(jsonb_build_object('name', 'Zed ' || n, 'supplier', 'Zed & Hart', 'pack', '11 gal keg',
          'line_key', 'zed ' || n || '|11 gal keg', 'par_tenths', 20, 'tied', false)) from generate_series(1, 148) n), 150)`);
      const last = await Promise.all(["Zed last", "Zed other"].map((name) => change(actors.BEARER_BOB, "POST", { line: line(name) })));
      expect(last.map((response) => response.status).sort()).toEqual([201, 400]);
      expect((await read(actors.BEARER_BOB)).lines).toHaveLength(150);

      runs(BOB, "revoked");
      runs(ALICE, "verified");
      expect((await read(actors.BEARER_ALICE)).lines).toMatchObject([{ id: hers[0]!.id, name: "Zed stout", countTenths: 30, onHandTenths: 25 }]);

      // A sheet adds the line she does not hold, with its count as a move on the record. The line she holds stays as it is.
      const { POST: bring } = await import("@/app/api/business/import/route");
      const text = "Item\tSupplier\tPack\tPar\tIn stock\nZed stout\tZed & Hart\t11 gal keg\t2\t3\nZed porter\tZed & Hart\t11 gal keg\t2\t2.5";
      const brought = await bring(request("/api/business/import", { bearer: actors.BEARER_ALICE, method: "POST", body: { venueId: PUB, kind: "stock", text, confirm: true } }));
      expect(brought.status).toBe(201);
      expect(await brought.json()).toMatchObject({ saved: { added: 1, alreadyThere: 1, refused: 0, unfinished: false } });
      expect((await read(actors.BEARER_ALICE)).lines).toMatchObject([
        { name: "Zed porter", countTenths: 25, onHandTenths: 25 }, { name: "Zed stout", countTenths: 30, onHandTenths: 25 },
      ]);
      expect(truth(`select string_agg(m.kind || ':' || m.tenths::integer, ',' order by m.seq) from public.pub_stock_moves m
        join public.pub_stock_lines s on s.id = m.line_id where s.venue_id = '${PUB}' and s.name = 'Zed porter'`)).toBe("count:25");

      // Export crosses the PostgREST page boundary and keeps the precision of each sale.
      truth(`insert into public.pub_stock_moves (line_id, written_by, kind, tenths, key)
        select s.id, '${ALICE}', 'sale', -0.113636, 'tab:porter:' || n
        from public.pub_stock_lines s cross join generate_series(1, 1000) n
        where s.venue_id = '${PUB}' and s.name = 'Zed porter'`);
      const { GET: download } = await import("@/app/api/business/export/route");
      const history = await download(request(`/api/business/export?venueId=${PUB}&sheet=history`, { bearer: actors.BEARER_ALICE }));
      expect(history.status).toBe(200);
      const porter = (await history.text()).split("\r\n").filter((row) => row.includes(",Zed porter,"));
      expect(porter).toHaveLength(1001);
      expect(porter[0]).toContain(",Sale,,,0.0113636,");
      expect(porter.at(-1)).toContain(",Count,2.5,");
    });

    it("shows the later operator none of the earlier operator's supplier orders, and receives an order into stock once under two requests at once", async () => {
      const stock = await import("@/app/api/business/stock/route");
      const { GET, POST, PATCH } = await import("@/app/api/business/orders/route");
      const orders = "/api/business/orders";
      type Order = { id: string; status: string; revision: number; lines: { lineKey: string; ordered: number; received: number | null }[] };
      const read = async (bearer: string) => {
        const response = await GET(request(`${orders}?venueId=${PUB}`, { bearer }));
        expect(response.status).toBe(200);
        const text = await response.text();
        return { text, orders: (JSON.parse(text) as { orders: Order[] }).orders };
      };
      const send = (bearer: string, method: "POST" | "PATCH", body: Record<string, unknown>) =>
        (method === "POST" ? POST : PATCH)(request(orders, { bearer, method, body: { venueId: PUB, ...body } }));
      const held = async (bearer: string) => ((await (await stock.GET(request(`/api/business/stock?venueId=${PUB}`, { bearer }))).json()) as
        { lines: { id: string; name: string; onHandTenths: number | null }[] }).lines;

      const line = (await held(actors.BEARER_ALICE)).find((row) => row.name === "Zed stout");
      expect(line).toMatchObject({ onHandTenths: 25 });
      // The save goes out twice at once with one key. Both answer the same order, and the pub holds one.
      const order = { supplier: "Zed & Hart", lines: [{ id: line!.id, packs: 2 }], key: "zed-order-0001" };
      const [saved, again] = await Promise.all([0, 1].map(() => send(actors.BEARER_ALICE, "POST", order)));
      expect([saved!.status, again!.status]).toEqual([201, 201]);
      const { id } = (await saved!.json()) as { id: string };
      expect(await again!.json()).toEqual({ id });
      expect(truth(`select count(*) from public.pub_supplier_orders where venue_id = '${PUB}'`)).toBe("1");
      expect((await send(actors.BEARER_ALICE, "PATCH", { id, revision: 1, status: "sent" })).status).toBe(200);
      const received = [{ lineKey: (await read(actors.BEARER_ALICE)).orders[0]!.lines[0]!.lineKey, packs: 2 }];

      runs(ALICE, "revoked");
      runs(BOB, "verified");
      const his = await read(actors.BEARER_BOB);
      expect(his.text).not.toMatch(/zed/i);
      expect(his.orders).toEqual([]);
      for (const change of [{ status: "cancelled" }, { received }]) {
        const denied = await send(actors.BEARER_BOB, "PATCH", { id, revision: 2, ...change });
        const missing = await send(actors.BEARER_BOB, "PATCH", { id: "00000000-0000-4000-8000-000000000000", revision: 2, ...change });
        expect([denied.status, missing.status]).toEqual([400, 400]);
        const text = await denied.text();
        expect(text).not.toMatch(/zed/i);
        expect(text).toBe(await missing.text());
      }
      expect(truth(`select status || ':' || revision from public.pub_supplier_orders where id = '${id}'`)).toBe("sent:2");

      runs(BOB, "revoked");
      runs(ALICE, "verified");
      // Two requests at once receive it with the same amounts. Both answer that it is saved, and the stock takes the delivery once.
      const twice = await Promise.all([0, 1].map(() => send(actors.BEARER_ALICE, "PATCH", { id, revision: 2, received })));
      expect(twice.map((response) => response.status)).toEqual([200, 200]);
      expect(truth(`select count(*) from public.pub_stock_moves where order_id = '${id}'`)).toBe("1");
      expect((await held(actors.BEARER_ALICE)).find((row) => row.id === line!.id)?.onHandTenths).toBe(45);
      // Another amount for the same order is a second receive, and it is refused.
      const other = await send(actors.BEARER_ALICE, "PATCH", { id, revision: 2, received: [{ ...received[0]!, packs: 1 }] });
      expect(other.status).toBe(409);
      expect((await held(actors.BEARER_ALICE)).find((row) => row.id === line!.id)?.onHandTenths).toBe(45);
      expect((await read(actors.BEARER_ALICE)).orders).toMatchObject([{ id, status: "received", revision: 3, lines: [{ ordered: 2, received: 2 }] }]);
    });

    it("shows the later operator none of the earlier operator's tabs, keeps one of two rounds sent at once and hands the other the tab, writes an attempt sent twice once, takes a round out of the pub's stock as her own move, holds the open tabs at their limit, and keeps her day's money from him", async () => {
      const { GET, POST, PATCH } = await import("@/app/api/business/tabs/route");
      const tabs = "/api/business/tabs";
      type Tab = { id: string; revision: number; lines: { field: string; quantity: number }[] };
      const read = async (bearer: string, only = "") => {
        const response = await GET(request(`${tabs}?venueId=${PUB}${only}`, { bearer }));
        expect(response.status).toBe(200);
        const text = await response.text();
        return { text, ...(JSON.parse(text) as { open: Tab[]; closed: { totalPence: number }[] }) };
      };
      const open = (bearer: string, label: string, key: string = crypto.randomUUID()) =>
        POST(request(tabs, { bearer, method: "POST", body: { venueId: PUB, key, label } }));
      const change = (bearer: string, tab: Pick<Tab, "id" | "revision">, asked: Record<string, unknown>, key: string = crypto.randomUUID()) =>
        PATCH(request(tabs, { bearer, method: "PATCH", body: { venueId: PUB, key, id: tab.id, revision: tab.revision, change: asked } }));
      // The pub's own price list prices a round, so each round is a drink the list holds at the price it holds.
      const { readBusinessPrices } = await import("@/lib/businessPrices.server");
      const priced = (await readBusinessPrices(PUB)).drinks.filter((drink) => drink.field.length <= 60)
        .map((drink) => ({ field: drink.field, name: drink.field, unitPence: Math.round(drink.price * 100) }));
      // One pint on the list will pour from a keg on Alice's stock list. The other rounds are drinks with no recipe, so they move no stock.
      const wired = JSON.parse(truth(`select coalesce(json_agg(field), '[]') from (select field from public.pub_drink_costs where venue_id = '${PUB}'
        union select field from public.pub_drink_specs where venue_id = '${PUB}') recipe`)) as string[];
      const pint = priced.find((drink) => drink.field.endsWith(", pint"))!;
      const listed = priced.filter((drink) => drink !== pint && !wired.includes(drink.field)).slice(0, 2);
      const round = (drink: number, quantity: number) => ({ type: "add", lines: [{ ...listed[drink]!, quantity }] });

      runs(BOB, "revoked");
      runs(ALICE, "verified");
      const opening = crypto.randomUUID();
      const opened = await open(actors.BEARER_ALICE, "Zed table", opening);
      expect(opened.status).toBe(201);
      const hers = ((await opened.json()) as { tab: Tab }).tab;
      // The reply to the open is lost and the phone asks again with the same key: the same tab, and still one "Zed table".
      const reopened = await open(actors.BEARER_ALICE, "Zed table", opening);
      expect(reopened.status).toBe(201);
      expect(((await reopened.json()) as { tab: Tab }).tab).toEqual(hers);
      expect(truth(`select count(*) from public.pub_tabs where label = 'Zed table'`)).toBe("1");
      // Two phones send a round on the same revision. One is kept. The other gets the tab as it stands and writes nothing.
      const sent = [round(0, 2), round(1, 1)].map((asked) => ({ asked, key: crypto.randomUUID() }));
      const rounds = await Promise.all(sent.map(({ asked, key }) => change(actors.BEARER_ALICE, hers, asked, key)));
      expect(rounds.map((response) => response.status).sort()).toEqual([200, 409]);
      const lost = rounds.findIndex((response) => response.status === 409);
      const late = (await rounds[lost]!.json()) as { code: string; details: { tab: Tab } };
      expect(late).toMatchObject({ code: "TAB_CHANGED", details: { tab: { id: hers.id, revision: 1 } } });
      expect(late.details.tab.lines).toHaveLength(1);
      expect(truth(`select revision || ':' || jsonb_array_length(lines) from public.pub_tabs where id = '${hers.id}'`)).toBe("1:1");
      // The phone that lost sends its round at the revision it was handed. Then the phone that won, which never got
      // its reply, sends its round again with the same key at the revision it read. Its round is on the tab once.
      expect((await change(actors.BEARER_ALICE, late.details.tab, sent[lost]!.asked, sent[lost]!.key)).status).toBe(200);
      const again = await change(actors.BEARER_ALICE, hers, sent[1 - lost]!.asked, sent[1 - lost]!.key);
      expect(again.status).toBe(200);
      const now = ((await again.json()) as { tab: Tab }).tab;
      expect(now).toMatchObject({ id: hers.id, revision: 2 });
      expect(now.lines.map((line) => line.quantity).sort()).toEqual([1, 2]);
      expect(truth(`select revision || ':' || jsonb_array_length(lines) from public.pub_tabs where id = '${hers.id}'`)).toBe("2:2");

      runs(ALICE, "revoked");
      runs(BOB, "verified");
      const his = await read(actors.BEARER_BOB);
      expect(his.text).not.toMatch(/zed/i);
      expect(his.open).toEqual([]);
      expect((await change(actors.BEARER_BOB, now, { type: "void" })).status).toBe(404);
      // A key that Alice's tab took opens nothing of hers for him, and tells him nothing.
      expect((await change(actors.BEARER_BOB, now, { type: "void" }, sent[0]!.key)).status).toBe(404);
      expect(truth(`select status from public.pub_tabs where id = '${hers.id}'`)).toBe("open");

      // 79 tabs fill his pub to one place short. Two requests at once then ask for the last place, and one of them gets it.
      truth(`select count(*) from generate_series(1, 79) n,
        lateral public.open_pub_tab('${PUB}', array['${PUB}'], array['${BOB}']::uuid[], '${BOB}', 'Table ' || n, 80, gen_random_uuid())`);
      const last = await Promise.all(["Zed last", "Zed other"].map((label) => open(actors.BEARER_BOB, label)));
      expect(last.map((response) => response.status).sort()).toEqual([201, 400]);
      expect((await read(actors.BEARER_BOB)).open).toHaveLength(80);

      runs(BOB, "revoked");
      runs(ALICE, "verified");
      const back = await read(actors.BEARER_ALICE);
      expect(back.open).toMatchObject([now]);

      // Ten pints go on her tab. They leave her keg in the same write, as a sale that names her and the tab.
      const { pubCostsStore } = await import("@/lib/pubCostsStore");
      const { pubStockStore } = await import("@/lib/pubStockStore");
      const keg = "zed stout|11 gal keg";
      await pubCostsStore().linkDrink(PUB, ALICE, pint.field, keg);
      await pubStockStore().add(PUB, ALICE, [{ name: "Zed stout", supplier: "Zed & Hart", pack: "11 gal keg", parTenths: 20, tied: false }]);
      const line = truth(`select id from public.pub_stock_lines where venue_id = '${PUB}' and written_by = '${ALICE}' and line_key = '${keg}'`);
      expect(await pubStockStore().count(PUB, ALICE, line, keg, 50)).toMatchObject({ lastMove: expect.any(Number) });
      const poured = () => truth(`select coalesce(string_agg(kind || ':' || trim_scale(tenths) || ':' || written_by, ',' order by seq), '') from public.pub_stock_moves
        where line_id = '${line}' and key like 'tab:${hers.id}:%'`);
      const pints = await change(actors.BEARER_ALICE, now, { type: "add", lines: [{ ...pint, quantity: 10 }] });
      expect(pints.status).toBe(200);
      const full = ((await pints.json()) as { tab: Tab }).tab;
      expect(poured()).toBe(`sale:-1.13636:${ALICE}`);
      // Six of them come off, and six pints go back. Her stock list reads the keg less four pints.
      const fewer = await change(actors.BEARER_ALICE, full, { type: "quantity", line: full.lines.findIndex((row) => row.field === pint.field), quantity: 4 });
      expect(fewer.status).toBe(200);
      expect(poured()).toBe(`sale:-1.13636:${ALICE},sale:0.681816:${ALICE}`);
      expect(truth(`select count_tenths + moved from public.pub_stock_moved(array['${PUB}'], array['${ALICE}']::uuid[]) where line_id = '${line}'`)).toBe("49.545456");
      // A close that is sent twice closes the tab once, books no stock, and the night counts it once.
      const closing = crypto.randomUUID();
      const four = ((await fewer.json()) as { tab: Tab }).tab;
      for (const attempt of [1, 2]) expect((await change(actors.BEARER_ALICE, four, { type: "close" }, closing)).status, `close ${attempt}`).toBe(200);
      expect(truth(`select revision || ':' || status from public.pub_tabs where id = '${hers.id}'`)).toBe("5:closed");
      expect(poured()).toBe(`sale:-1.13636:${ALICE},sale:0.681816:${ALICE}`);
      expect((await read(actors.BEARER_ALICE)).closed.map((tab) => tab.totalPence)).toEqual([2 * listed[0]!.unitPence + listed[1]!.unitPence + 4 * pint.unitPence]);
      // The bar's screen asks for the open tabs only: the same open tabs, and no closed one.
      const screen = await read(actors.BEARER_ALICE, "&tabs=open");
      expect([screen.open.map((tab) => tab.id), screen.closed]).toEqual([(await read(actors.BEARER_ALICE)).open.map((tab) => tab.id), []]);
      // A round at a price the list does not hold writes nothing and says the price now.
      const other = await open(actors.BEARER_ALICE, "Zed bar");
      const dear = await change(actors.BEARER_ALICE, ((await other.json()) as { tab: Tab }).tab, { type: "add", lines: [{ ...listed[0]!, quantity: 1, unitPence: listed[0]!.unitPence + 1 }] });
      expect(dear.status).toBe(409);
      expect(await dear.json()).toMatchObject({ code: "PRICE_CHANGED", details: { prices: [{ field: listed[0]!.field, unitPence: listed[0]!.unitPence }] } });
      expect(truth(`select revision || ':' || lines::text from public.pub_tabs where label = 'Zed bar'`)).toBe("0:[]");

      // Before migration 0347 the database has no `change_pub_tab_stock`. A round is then saved by the function of 0345 and books no stock.
      const stockFunction = "change_pub_tab_stock(text[],uuid[],uuid,uuid,integer,text,jsonb,uuid,jsonb)";
      const bar = { id: truth(`select id from public.pub_tabs where label = 'Zed bar'`), revision: 0 };
      const booked = () => truth(`select coalesce(string_agg(kind || ':' || trim_scale(tenths), ',' order by seq), '') from public.pub_stock_moves where key like 'tab:${bar.id}:%'`);
      const send = async (asked: Record<string, unknown>) => {
        expect((await change(actors.BEARER_ALICE, bar, asked)).status).toBe(200);
        bar.revision += 1;
        return booked();
      };
      const pour = () => send({ type: "add", lines: [{ ...pint, quantity: 1 }] });
      const gone = () => truth(`alter function public.${stockFunction} rename to change_pub_tab_stock_later`);
      const applied = () => truth(`alter function public.change_pub_tab_stock_later(text[],uuid[],uuid,uuid,integer,text,jsonb,uuid,jsonb) rename to change_pub_tab_stock`);
      expect(await pour()).toBe("sale:-0.113636");
      gone();
      expect(await pour()).toBe("sale:-0.113636");
      // The migration is applied. The server asks for the function again after a minute, and from then a round leaves the stock.
      applied();
      expect(await pour()).toBe("sale:-0.113636");
      const later = Date.now() + 61_000;
      const clock = vi.spyOn(Date, "now").mockReturnValue(later);
      try {
        expect(await pour()).toBe("sale:-0.113636,sale:-0.113636");
      } finally {
        clock.mockRestore();
      }
      // This server remembers again that the function is not there, and it is there by now. A drink that comes off asks
      // for it all the same, so the two pints that another server could have booked go back. The round after it books at once.
      gone();
      expect(await pour()).toBe("sale:-0.113636,sale:-0.113636");
      applied();
      expect(await send({ type: "remove", line: 0 })).toBe("sale:-0.113636,sale:-0.113636,sale:0.227272");
      expect(await pour()).toBe("sale:-0.113636,sale:-0.113636,sale:0.227272,sale:-0.113636");

      // Her day book reads the same day: the money of the one closed tab, the open tab apart, and what the tabs poured.
      const { GET: dayBook } = await import("@/app/api/business/day/route");
      type Day = { from: string; to: string; tabs: { takingsPence: number; closed: number; open: { count: number; pence: number } | null; drinks: { total: number } }; stock: { soldTenths: number }; tables: unknown };
      const day = async (bearer: string, on = "") => {
        const response = await dayBook(request(`/api/business/day?venueId=${PUB}${on && `&day=${on}`}`, { bearer }));
        expect(response.status).toBe(200);
        const text = await response.text();
        return { text, ...(JSON.parse(text) as { book: Day }).book };
      };
      const poursOf = (account: string, { from, to }: Day) => Number(truth(`select coalesce(round(-sum(m.tenths), 2), 0) from public.pub_stock_moves m
        join public.pub_stock_lines l on l.id = m.line_id where l.venue_id = '${PUB}' and l.written_by = '${account}'
        and m.created_at >= '${from}' and m.created_at < '${to}' and m.kind = 'sale'`));
      // Two days ago she closed the same tab once more and poured three tenths of the keg. Neither is in today's figures.
      truth(`insert into public.pub_tabs (venue_id, written_by, label, status, lines, open_key, opened_at, closed_at)
        select venue_id, written_by, 'Zed old', 'closed', lines, gen_random_uuid(), now() - interval '49 hours', now() - interval '48 hours'
        from public.pub_tabs where id = '${hers.id}'`);
      truth(`insert into public.pub_stock_moves (line_id, written_by, kind, tenths, key, created_at)
        values ('${line}', '${ALICE}', 'sale', -3, 'tab:zed-old', now() - interval '48 hours')`);
      // A group of 8 she said yes to on that day, and a group of 6 for tomorrow with no answer yet.
      truth(`insert into public.table_requests (requester_user_id, venue_id, requester_name, party_size, requested_date, requested_time,
          contact_kind, contact_value, delivery, delivered_at, outcome, outcome_at)
        values ('${ALICE}', '${PUB}', 'Zed guest', 8, ((now() - interval '53 hours') at time zone 'Europe/London')::date, '20:00', 'email', 'zed@example.com', 'emailed', now(), 'accepted', now()),
          ('${ALICE}', '${PUB}', 'Zed guest', 6, ((now() + interval '24 hours') at time zone 'Europe/London')::date, '20:00', 'email', 'zed@example.com', 'emailed', now(), null, null)`);
      const taken = 2 * listed[0]!.unitPence + listed[1]!.unitPence + 4 * pint.unitPence;
      const herDay = await day(actors.BEARER_ALICE);
      expect(herDay.tables).toEqual({ ready: true, waiting: 1, expected: { groups: 0, people: 0, held: 0 } });
      expect(herDay.tabs).toMatchObject({ takingsPence: taken, closed: 1, voided: 0, open: { count: 1, pence: pint.unitPence, earlier: 0 }, drinks: { total: 7 } });
      expect(poursOf(ALICE, herDay)).toBeGreaterThan(0);
      expect(herDay.stock).toMatchObject({ ready: true, soldTenths: poursOf(ALICE, herDay) });
      expect(herDay.text).not.toMatch(new RegExp(`${ALICE}|${BOB}|Zed table|Zed bar|Zed old|Zed guest|zed@`, "i"));
      // The day she asks for by its date holds that tab and that pour, and no open tab.
      const before = await day(actors.BEARER_ALICE, truth(`select ((now() - interval '53 hours') at time zone 'Europe/London')::date`));
      expect(before.tabs).toMatchObject({ takingsPence: taken, closed: 1, open: null, drinks: { total: 7 } });
      expect(before.stock).toMatchObject({ ready: true, soldTenths: 3 });
      expect(before.tables).toEqual({ ready: true, waiting: null, expected: { groups: 1, people: 8, held: 0 } });
      const { POST: bring } = await import("@/app/api/business/import/route");
      const till = (bearer: string, stamp?: string) => bring(request("/api/business/import", { bearer, method: "POST", body: {
        venueId: PUB, kind: "till", text: "Day,Item,Sold,Gross,Refunds\n2025-02-02,P01,2,11.50,0", fields: [pint.field], stamp, confirm: Boolean(stamp),
      } }));
      const profit = (bearer: string) => dayBook(request(`/api/business/day?venueId=${PUB}&day=2025-02-02&profit=1`, { bearer }));
      const preview = await till(actors.BEARER_ALICE);
      expect(preview.status).toBe(200);
      const { stamp } = await preview.json();
      expect((await till(actors.BEARER_BOB, stamp)).status).toBe(403);
      expect((await till(actors.BEARER_ALICE, stamp)).status).toBe(201);
      expect((await till(actors.BEARER_ALICE, stamp)).status).toBe(409);
      expect(await (await profit(actors.BEARER_ALICE)).json()).toMatchObject({ profit: { source: "till", gross: 1150 } });
      expect(truth(`select written_by from public.pub_till_days where venue_id = '${PUB}'`)).toBe(ALICE);
      // The operator after her reads a day with none of her money, her drinks or her pours in it.
      runs(ALICE, "revoked");
      runs(BOB, "verified");
      expect((await profit(actors.BEARER_ALICE)).status).toBe(403);
      expect(await (await profit(actors.BEARER_BOB)).json()).toMatchObject({ profit: { source: "tabs", gross: 0 } });
      const hisDay = await day(actors.BEARER_BOB);
      expect(hisDay.tabs).toMatchObject({ takingsPence: 0, closed: 0, open: { count: 80, pence: 0 }, drinks: { total: 0, top: [] } });
      expect(hisDay.stock).toMatchObject({ ready: true, soldTenths: 0, lines: [] });
    });

    it("clears its rows", () => {
      for (const table of ["pub_cost_lines", "pub_drink_costs", "pub_cost_settings", "pub_stock_lines", "pub_supplier_orders", "pub_drink_specs", "pub_tabs", "pub_till_days"]) truth(`delete from public.${table} where venue_id = '${PUB}'`);
      truth(`delete from public.venue_operators where venue_id = '${PUB}' and account_id in ('${ALICE}', '${BOB}')`);
    });
  });
}
