import { afterEach, describe, expect, it, vi } from "vitest";

const indexState = vi.hoisted(() => ({ delayMs: 0, fail: false }));

vi.mock("@/lib/venueIndex", () => ({
  getVenueIndex: async () => {
    if (indexState.fail) throw new Error("index unavailable");
    if (indexState.delayMs) await new Promise((resolve) => setTimeout(resolve, indexState.delayMs));
    return new Map([
      ["venue-crown", { id: "venue-crown", name: "The Crown", borough: "Westminster", lat: 51.5136, lng: -0.1318 }],
    ]);
  },
}));

import { __resetDiary, diaryStore } from "@/lib/diaryStore";
import { palNoveltyForAsk, palTasteFitForAsk, readPalTaste, readPalVisitedVenues } from "@/lib/palTaste.server";
import { DEFAULT_PAL_DRAFT } from "@/lib/pubPal";
import * as pubPalStore from "@/lib/pubPalStore";
import type { RatingValue } from "@/lib/ratings";
import { profileStore } from "@/lib/profileStore";

async function logVisit(ownerUserId: string, visitedOn: string, rating: RatingValue | null): Promise<void> {
  const created = await diaryStore().create({
    ownerUserId,
    venueId: "venue-crown",
    venueName: "The Crown",
    visitedOn,
    rating,
    review: "",
    visibility: "private",
  });
  expect(created.status).toBe("created");
}

describe("readPalTaste", () => {
  it("uses the owner's declared favourite drink without borrowing another handle's profile", async () => {
    const handles = vi.spyOn(profileStore(), "getHandleByUserId").mockImplementation(async (ownerId) => ownerId === "owner-profile" ? "own-profile" : null);
    const profiles = vi.spyOn(profileStore(), "getByHandle").mockResolvedValue({ id: "profile-1", handle: "own-profile", userId: "owner-profile", favouriteDrink: "Gin and beer", createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z" });
    expect(await readPalTaste("owner-profile", 1_000)).toMatchObject({ declaredDrink: "Gin and beer", visits: 0 });
    expect(profiles).toHaveBeenCalledWith("own-profile");
    handles.mockResolvedValue("someone-else");
    expect(await readPalTaste("owner-mismatch", 1_000)).toBeNull();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    pubPalStore.__resetPubPalStore();
    __resetDiary();
    indexState.delayMs = 0;
    indexState.fail = false;
  });

  it("reads only the owner's own diary, by account id", async () => {
    await logVisit("owner-a", "2026-10-02", 4.5);
    await logVisit("owner-b", "2026-10-03", 1);

    const taste = await readPalTaste("owner-a", 1_000);

    expect(taste).toMatchObject({ visits: 1, loved: ["The Crown"], notKeen: [], lastVisit: { name: "The Crown" } });
    expect(await readPalTaste("owner-nobody", 1_000)).toBeNull();
  });

  it("reads where the owner has been only while the taste read is on, and says when it is off", async () => {
    await logVisit("owner-new", "2026-10-02", 4);
    expect(await readPalVisitedVenues("owner-new")).toEqual({ kind: "read", venueIds: new Set(["venue-crown"]) });
    expect(await readPalVisitedVenues("owner-empty")).toEqual({ kind: "read", venueIds: new Set() });

    expect((await pubPalStore.createPubPalResult("owner-new", { ...DEFAULT_PAL_DRAFT, name: "Moss" })).ok).toBe(true);
    expect((await pubPalStore.updatePubPalResult("owner-new", { proposalPreferences: { taste: false } })).ok).toBe(true);
    const listForOwner = vi.spyOn(diaryStore(), "listForOwner");
    expect(await readPalVisitedVenues("owner-new")).toEqual({ kind: "off" });
    expect(listForOwner).not.toHaveBeenCalled();

    vi.spyOn(pubPalStore, "getPubPalResult").mockRejectedValueOnce(new Error("pal unavailable"));
    expect(await readPalVisitedVenues("owner-empty")).toEqual({ kind: "off" });
  });

  it("reads no one for an ordinary ask, and tells a novelty ask what it left out or why it could not", async () => {
    const ownerId = vi.fn(async () => "owner-novel");
    const ordinary = await palNoveltyForAsk("Find four pubs in Soho", ownerId);
    const body = { answer: "Four picks." };
    expect(ordinary.tell(body)).toBe(body);
    expect(ordinary.excludeVenueIds).toBeUndefined();
    expect(ownerId).not.toHaveBeenCalled();

    await logVisit("owner-novel", "2026-10-02", 4);
    const novel = await palNoveltyForAsk("Somewhere new in Soho", ownerId);
    expect(novel.excludeVenueIds).toEqual(new Set(["venue-crown"]));
    expect(novel.tell(body)).toEqual(body);

    const signedOut = await palNoveltyForAsk("Surprise me", async () => null);
    expect(signedOut.excludeVenueIds).toBeUndefined();
    expect(signedOut.tell(body).answer).toBe("I don't know where you've been yet. Four picks.");
  });

  it("reads the asker's pubs for a pub pick only, and never once the taste read is off", async () => {
    await logVisit("owner-fit", "2026-10-02", 1);
    const ownerId = vi.fn(async () => "owner-fit");
    expect(await palTasteFitForAsk("How do I get home from Soho to Brixton?", ownerId)).toBeNull();
    expect(ownerId).not.toHaveBeenCalled();

    const fit = await palTasteFitForAsk("Find four pubs in Soho", ownerId);
    expect(fit).toMatchObject({ notKeen: new Set(["venue-crown"]), visited: new Set(["venue-crown"]) });
    expect(await palTasteFitForAsk("Find four pubs in Soho", async () => null)).toBeNull();
    expect(await palTasteFitForAsk("Find four pubs in Soho", async () => { throw new Error("session unavailable"); })).toBeNull();

    expect((await pubPalStore.createPubPalResult("owner-fit", { ...DEFAULT_PAL_DRAFT, name: "Moss" })).ok).toBe(true);
    expect((await pubPalStore.updatePubPalResult("owner-fit", { proposalPreferences: { taste: false } })).ok).toBe(true);
    expect(await palTasteFitForAsk("Find four pubs in Soho", ownerId)).toBeNull();
  });

  it("reads nothing for an owner who turned the taste read off, even past a cached read", async () => {
    await logVisit("owner-off", "2026-10-02", 5);
    expect((await pubPalStore.createPubPalResult("owner-off", { ...DEFAULT_PAL_DRAFT, name: "Moss" })).ok).toBe(true);
    expect(await readPalTaste("owner-off", 1_000)).toMatchObject({ visits: 1 });

    expect((await pubPalStore.updatePubPalResult("owner-off", { proposalPreferences: { taste: false } })).ok).toBe(true);
    const listForOwner = vi.spyOn(diaryStore(), "listForOwner");
    expect(await readPalTaste("owner-off", 1_000)).toBeNull();
    expect(await readPalTaste("owner-off", 2_000)).toBeNull();
    expect(listForOwner).not.toHaveBeenCalled();

    expect((await pubPalStore.updatePubPalResult("owner-off", { proposalPreferences: { taste: true } })).ok).toBe(true);
    expect(await readPalTaste("owner-off", 3_000)).toMatchObject({ visits: 1 });
  });

  it("fails closed when the Pal's setting cannot be read", async () => {
    await logVisit("owner-unknown", "2026-10-02", 5);
    vi.spyOn(pubPalStore, "getPubPalResult").mockResolvedValue({ ok: false, error: "error" });
    expect(await readPalTaste("owner-unknown", 1_000)).toBeNull();
  });
});
