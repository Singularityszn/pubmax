import { beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_PUBLIC_PRICE_VENUES } from "@/lib/publicPricePresence";

const sources = vi.hoisted(() => ({ pubs: vi.fn(), logged: vi.fn(), bundle: vi.fn(), aliases: vi.fn(), owner: vi.fn(), updates: vi.fn() }));
vi.mock("@/lib/ukBaseIndex", () => ({ lookupUkBasePubs: sources.pubs }));
vi.mock("@/lib/loggedPintPresence.server", () => ({ readLoggedPintVenueIds: sources.logged }));
vi.mock("@/lib/ukPriceBundle.server", () => ({ ukPriceBundleRowsByVenue: sources.bundle }));
vi.mock("@/lib/venueAliases", () => ({ loadVenueAliasResolver: sources.aliases }));
vi.mock("@/lib/publicPricePresence.server", () => ({ readPublicPricePresence: sources.owner }));
vi.mock("@/lib/priceUpdates.server", () => ({ venuePriceUpdatesFor: sources.updates }));
import { readPublicBasePricePresence } from "@/lib/publicBasePricePresence.server";

beforeEach(() => {
  vi.resetAllMocks();
  sources.pubs.mockResolvedValue(new Map([["venue-uk-n1", { status: "ready", pub: { id: "venue-uk-n1", curatedVenueId: "", name: "Test", address: "", lat: 53, lng: -2 } }]]));
  sources.logged.mockResolvedValue(new Set());
  sources.bundle.mockResolvedValue({ status: "ready", byVenue: new Map() });
  sources.aliases.mockResolvedValue({ status: "ready", canonical: (id: string) => id, storedIds: (id: string) => [id] });
  sources.owner.mockResolvedValue({});
  sources.updates.mockResolvedValue({ drink: [], food: [] });
});

describe("base pub price presence", () => {
  it("confirms absence for a real base pub when every source answers", async () => {
    expect(await readPublicBasePricePresence(["venue-uk-n1"])).toEqual({ "venue-uk-n1": "absent" });
  });
  it("keeps an unread source unknown", async () => {
    sources.logged.mockRejectedValue(new Error("unavailable"));
    expect(await readPublicBasePricePresence(["venue-uk-n1"])).toEqual({ "venue-uk-n1": "unknown" });
  });
  it("keeps every price group unknown when the last requested pub file fails", async () => {
    const ids = Array.from({ length: MAX_PUBLIC_PRICE_VENUES }, (_, i) => `venue-uk-n${i + 1}`);
    const damaged = "venue-uk-w1";
    ids.push(damaged);
    sources.pubs.mockImplementation(async (requested: string[]) => {
      const failed = requested.includes(damaged);
      return new Map(requested.map((id) => {
        const pub = { id, curatedVenueId: "", name: "Test", address: "", lat: 53, lng: -2 };
        return [id, failed ? { status: "unavailable" } : { status: "ready", pub }];
      }));
    });
    expect(await readPublicBasePricePresence(ids)).toEqual(Object.fromEntries(ids.map((id) => [id, "unknown"])));
  });
  it("keeps an unavailable menu read unknown and honours a known logged price", async () => {
    sources.updates.mockResolvedValue(null);
    expect(await readPublicBasePricePresence(["venue-uk-n1"])).toEqual({ "venue-uk-n1": "unknown" });
    sources.logged.mockResolvedValue(new Set(["venue-uk-n1"]));
    expect(await readPublicBasePricePresence(["venue-uk-n1"])).toEqual({ "venue-uk-n1": "present" });
  });
  it("treats an estimate or a wine row as no pint price, and a recorded pint as present", async () => {
    sources.bundle.mockResolvedValue({ status: "ready", byVenue: new Map([["venue-uk-n1", [{ standing: "estimate" }]]]) });
    expect(await readPublicBasePricePresence(["venue-uk-n1"])).toEqual({ "venue-uk-n1": "absent" });
    sources.bundle.mockResolvedValue({ status: "ready", byVenue: new Map([["venue-uk-n1", [{ standing: "listed", category: "wine", drinkLabel: "Merlot" }]]]) });
    expect(await readPublicBasePricePresence(["venue-uk-n1"])).toEqual({ "venue-uk-n1": "absent" });
    const beer = { standing: "listed", category: "beer", sourceUrl: "https://example.com/menu", priceGbp: 4, observedAt: "2026-09-01" };
    // A base sheet cannot display a legacy beer row without a name or serving.
    sources.bundle.mockResolvedValue({ status: "ready", byVenue: new Map([["venue-uk-n1", [beer]]]) });
    expect(await readPublicBasePricePresence(["venue-uk-n1"])).toEqual({ "venue-uk-n1": "absent" });
    sources.bundle.mockResolvedValue({ status: "ready", byVenue: new Map([["venue-uk-n1", [{ ...beer, servingSize: "Pint" }]]]) });
    expect(await readPublicBasePricePresence(["venue-uk-n1"])).toEqual({ "venue-uk-n1": "present" });
  });
  it("does not hide a recorded price on the curated owner", async () => {
    sources.pubs.mockResolvedValue(new Map([["venue-uk-n1", { status: "ready", pub: { id: "venue-uk-n1", curatedVenueId: "venue-owner", name: "Test", address: "", lat: 53, lng: -2 } }]]));
    sources.owner.mockResolvedValue({ "venue-owner": "present" });
    expect(await readPublicBasePricePresence(["venue-uk-n1"])).toEqual({ "venue-uk-n1": "present" });
  });
});
