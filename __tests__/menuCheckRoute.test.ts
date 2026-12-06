import { afterEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/price-submit/route";
import { getPintDropById } from "@/lib/pintDropLookup";
import { listVisiblePintDrops } from "@/lib/pintDrops";
import { pintDropsStore } from "@/lib/pintDropsStore";

const { identity, schedule } = vi.hoisted(() => ({ identity: vi.fn(), schedule: vi.fn() }));
vi.mock("@/lib/contributionIdentity.server", () => ({ resolveContributionIdentity: identity }));
vi.mock("@/lib/billCheck.server", () => ({ billReaderKeyed: () => true, scheduleBillCheck: schedule }));
afterEach(() => vi.unstubAllEnvs());

it("saves two same-category menu prices together and returns the same dated record on retry", async () => {
  vi.stubEnv("SUPABASE_URL", "");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
  identity.mockResolvedValue({ ok: true, accountId: "fake-account", actor: "fake-actor", handle: "fake_reader" });
  const venueId = "venue-xjf3n0";
  const lines = [
    { name: "Test Nebula Fizz", category: "soft-drink", measure: "other", measureLabel: "330ml", pricePence: 321 },
    { name: "Test Orbit Fizz", category: "soft-drink", measure: "bottle", measureLabel: "", pricePence: 432 },
  ];
  function menuRequest(rows = lines) {
    const form = new FormData();
    form.set("kind", "menu-check");
    form.set("venueId", venueId);
    form.set("rows", JSON.stringify(rows));
    form.set("clientRequestId", "fake-menu-observation-test");
    form.set("menu_photo", new File([new Uint8Array([255, 216, 255, 217])], "fake-menu.jpg", { type: "image/jpeg" }));
    return new Request("http://localhost/api/price-submit", { method: "POST", body: form });
  }
  const first = await POST(menuRequest());
  expect(first.status).toBe(201);
  const saved = await first.json();
  expect(await (await POST(menuRequest())).json()).toEqual(saved);
  expect(listVisiblePintDrops(venueId).filter((drop) => drop.id === saved.id)).toMatchObject([
    { menuPrices: lines, priceGbp: null, createdAt: saved.checkedAt, provenance: "contributor" },
  ]);
  expect((await POST(menuRequest([{ ...lines[0]!, pricePence: 500 }]))).status).toBe(409);
  expect((await POST(menuRequest([lines[0]!, { ...lines[1]!, pricePence: -10 }]))).status).toBe(400);
  expect(schedule).not.toHaveBeenCalled();
  expect(await getPintDropById(saved.id)).toMatchObject({ menuPrices: lines, createdAt: saved.checkedAt });
  await pintDropsStore().moderate(saved.id, "hidden", "Test moderation");
  expect(await getPintDropById(saved.id)).toBeNull();
  identity.mockResolvedValue({ ok: false, httpStatus: 401, body: { error: "Sign in." } });
  expect((await POST(menuRequest())).status).toBe(401);
});
