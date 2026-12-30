import { expect, it, vi } from "vitest";

import { pubStockStore } from "@/lib/pubStockStore";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/storeBackend", async (original) => ({
  ...await original<typeof import("@/lib/storeBackend")>(),
  createDualBackendStore: (_memory: unknown, durable: unknown) => () => durable,
  admin: () => ({ rpc }),
}));
vi.mock("@/lib/pubRows.server", () => ({ pubRows: async () => ({ ids: ["pub"], writers: ["owner"] }) }));

it("sends a manager count only to the shift function, even when it is unavailable", async () => {
  const manager = { actor: "staff", grant: "invitation", keeper: "owner" };
  const count = () => pubStockStore().count("pub", manager, "line", "pale|keg", 20, { seen: 1, attempt: "count:abcdefgh" });
  rpc.mockResolvedValueOnce({ data: 2, error: null });
  expect(await count()).toEqual({ lastMove: 2 });
  expect(rpc).toHaveBeenCalledWith("work_pub_shift", expect.objectContaining({
    p_actor: manager.actor, p_grant: manager.grant, p_action: "count",
    p_input: { p_line_id: "line", p_line_key: "pale|keg", p_tenths: 20, p_seen: 1, p_key: "count:abcdefgh" },
  }));
  rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202", message: "Shift unavailable" } });
  await expect(count()).rejects.toThrow("Shift unavailable");
  expect(rpc.mock.calls.map(([name]) => name)).toEqual(["work_pub_shift", "work_pub_shift"]);
});
