// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import MyListClient from "@/app/social/list/MyListClient";
import { DEFAULT_NIGHT_PROFILE_INPUT } from "@/lib/nightProfile";

const state = vi.hoisted(() => ({ user: "alice", read: vi.fn(), push: vi.fn() }));
vi.mock("@/components/auth/authContext", () => ({
  useAuth: () => ({ user: { id: state.user }, handle: state.user, accountRevision: 1 }),
}));
vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({ user: { id: state.user }, accountRevision: state.user === "alice" ? 1 : 2 }),
}));
vi.mock("@/components/auth/useViewerHandle", () => ({ useViewerHandle: () => state.user }));
vi.mock("@/components/auth/usePublicProfileCard", () => ({ usePublicProfileCard: () => null }));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("@/components/social/SocialSectionTabs", () => ({ default: () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: state.push }) }));
vi.mock("@/lib/authedFetch", () => ({ authedFetch: state.read, authedActionFetch: state.read }));
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); document.body.innerHTML = ""; });

it("folds two saves, a ranking and two diary visits into one place and forgets it on account change", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const a = { venueId: "venue-a", venueName: "The Lamb" };
  state.read.mockImplementation(async (url: string) => {
    const alice = state.user === "alice";
    if (url.includes("/been")) return Response.json({ count: 0, venues: [] });
    if (url.includes("saved-pubs")) return Response.json({ saved: alice ? [{ ...a, listType: "Want to Visit" }] : [] });
    if (url.includes("rankings")) return Response.json({ entries: alice ? [{ ...a, place: 1, band: "loved", score: 9 }] : [] });
    if (url.includes("wanted")) return Response.json({ status: "ready", wanteds: alice ? [{ ...a, id: "w", status: "open" }] : [] });
    return Response.json({ status: "ready", entries: alice ? ["01", "02"].map((id) => ({
      ...a, ownerUserId: "alice", visitedOn: "2026-01-" + id, id,
      review: "Private tasting note\nDish: " + (id === "01" ? "Pie #lunch" : "Soup"),
    })) : [] });
  });
  const node = document.body.appendChild(document.createElement("div"));
  const root = createRoot(node);
  await act(async () => root.render(<MyListClient tab="all" />));
  expect(node.querySelectorAll('[aria-label="All places"] li')).toHaveLength(1);
  expect(node.textContent).toContain("2 visits");
  expect(node.textContent).toContain("Rank 1");
  expect(node.textContent).not.toContain("Private tasting note");
  const search = node.querySelector<HTMLInputElement>('input[placeholder="Find a place, dish or tag"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "#lunch");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(node.querySelector('[aria-label="All places"]')?.textContent).toContain("Pie");
  expect(node.querySelector('[aria-label="All places"]')?.textContent).not.toContain("Soup");
  expect(node.textContent).not.toContain("Private tasting note");
  state.user = "bob";
  await act(async () => root.render(<MyListClient tab="all" />));
  expect(node.textContent).not.toContain("The Lamb");
  expect(node.textContent).not.toContain("Pie");
  await act(async () => root.unmount());
});

it("applies the same area, access and budget choices with Pal off, empty and on", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.user = "alice";
  const node = document.body.appendChild(document.createElement("div"));
  const root = createRoot(node);
  const { default: NearbyPubs } = await import("@/app/social/list/NearbyPubs");
  const venues = [
    { id: "venue-a", name: "The Lamb", lat: 51.539, lng: -0.144 },
    { id: "venue-b", name: "The Oak", lat: 51.539, lng: -0.146 },
  ];
  vi.stubGlobal("fetch", async (url: string) => {
    const v = venues.find((item) => url.endsWith(item.id));
    return Response.json(v ? { venue: { ...v, latitude: v.lat, longitude: v.lng, accessibility: { stepFree: v.id === "venue-b" } } } : venues);
  });
  let mode = "off";
  state.read.mockImplementation(async (url: string) => {
    if (url === "/api/pub-pal") return Response.json({ pal: { ownerId: "alice", proposalPreferences: { taste: mode !== "off" } } });
    if (url.includes("saved-pubs")) return Response.json({ saved: [] });
    return Response.json({ status: "ready", entries: mode === "on" ? [
      { venueId: "venue-b", venueName: "The Oak", ownerUserId: "alice", rating: 5, visitedOn: "2025-01-02", review: "Private tasting note" },
    ] : [] });
  });
  for (mode of ["off", "empty", "on"]) {
    state.read.mockClear();
    await act(async () => root.render(<NearbyPubs key={mode} />));
    const select = node.querySelector("select")!;
    await act(async () => { select.value = "camden"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    const toggle = (label: string) => act(async () => [...node.querySelectorAll("label")].find((l) => l.textContent?.includes(label))!.querySelector("input")!.click());
    await toggle("Use my Pal taste");
    const pubs = () => [...node.querySelectorAll('ol a')].map((row) => row.textContent);
    expect(pubs()[0]).toBe(mode === "on" ? "The Oak" : "The Lamb");
    if (mode === "off") expect(state.read).toHaveBeenCalledTimes(1);
    expect(node.textContent).not.toContain("Private tasting note");
    await toggle("Step-free");
    expect(pubs()).toEqual(["The Oak"]);
    await toggle("Under £6");
    expect(pubs()).toEqual([]);
    if (mode === "on") {
      state.read.mockClear();
      state.user = "bob";
      await act(async () => root.render(<NearbyPubs key={mode} />));
      expect(state.read).not.toHaveBeenCalled();
      expect([...node.querySelectorAll("label")].find((l) => l.textContent?.includes("Use my Pal taste"))!.querySelector("input")!.checked).toBe(false);
    }
  }
  venues.splice(0, venues.length, { id: "venue-mcr-a", name: "Northern Tap", lat: 53.481, lng: -2.241 });
  const select = node.querySelector("select")!;
  await act(async () => { select.value = "manchester-city-centre"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(node.textContent).toContain("Northern Tap");
  expect(node.textContent).toContain("Pint price unknown");
  await act(async () => root.unmount());
});

it("only shows current opt-in updates, refreshes removed friends and moved dates, and honours mutes", async () => {
  state.user = "alice";
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-07T17:00:00Z"));
  const { default: NextNight } = await import("@/app/social/list/NextNight");
  const node = document.body.appendChild(document.createElement("div"));
  const root = createRoot(node);
  const event = {
    id: "a", sourceId: "event-a", kind: "music", venueId: "venue-a", placeName: "The Lamb", title: "Live music", confidence: "confirmed",
    startsAt: "2026-11-07T19:00:00Z", observedAt: "2026-11-07T16:00:00Z", source: { label: "Pub", url: "https://example.org" },
  };
  let events = [event, { ...event, id: "b", sourceId: "event-b", title: "Unconfirmed", confidence: "listed" }];
  let checkIns = [{ handle: "bob", createdAt: "2026-11-07T16:50:00Z", expiresAt: "2026-11-07T19:00:00Z" }];
  let profile = { ...DEFAULT_NIGHT_PROFILE_INPUT,
    briefingPreferences: { ...DEFAULT_NIGHT_PROFILE_INPUT.briefingPreferences, mutedTopics: ["music"] },
    createdAt: event.observedAt, updatedAt: event.observedAt,
  };
  let conflict = false;
  const read = async (url: string, init?: RequestInit) => {
    if (url === "/api/me/night-profile") {
      if (init?.method === "PUT") {
        const update = JSON.parse(String(init.body));
        if (conflict || update.expectedUpdatedAt !== profile.updatedAt) return new Response(null, { status: 409 });
        profile = { ...profile, ...update.profile, updatedAt: new Date().toISOString() };
      }
      return Response.json({ profile });
    }
    return Response.json(url.startsWith("/api/out?") ? { status: "ready", events } : { checkIns });
  };
  state.read.mockClear().mockImplementation(read);
  vi.stubGlobal("fetch", vi.fn(read));
  await act(async () => root.render(<NextNight saved={new Set(["venue-a"])} handle="alice" />));
  expect(state.read).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  await act(async () => { node.querySelector("summary")!.click(); node.querySelectorAll("input").forEach((box) => box.click()); });
  const press = (name: string) => act(async () => [...node.querySelectorAll("button")].find((button) => button.textContent === name)!.click());
  expect(node.textContent).toContain("Live music");
  expect(node.textContent).toContain("bob");
  checkIns = [];
  events = [event, { ...event, startsAt: "2026-11-09T20:00:00Z", observedAt: "2026-11-07T16:30:00Z" }];
  await press("Refresh updates");
  expect(node.textContent).not.toContain("bob");
  expect(node.textContent).not.toContain("Live music");
  events = [event];
  await press("Refresh updates");
  await press("Mute this place");
  expect(profile.briefingPreferences.mutedTopics).toEqual(["music", "place:venue-a"]);
  await act(async () => root.render(null));
  await act(async () => root.render(<NextNight saved={new Set(["venue-a"])} handle="alice" />));
  await act(async () => { node.querySelector("summary")!.click(); node.querySelector("input")!.click(); });
  expect(node.textContent).not.toContain("Live music");
  await press("Refresh updates");
  expect(node.textContent).not.toContain("Live music");
  conflict = true;
  await press("Clear mutes");
  expect(node.textContent).not.toContain("Live music");
  expect(node.textContent).toContain("another device");
  conflict = false;
  await press("Clear mutes");
  expect(profile.briefingPreferences.mutedTopics).toEqual(["music"]);
  expect(node.textContent).toContain("Live music");
  profile.briefingPreferences.muteAll = true;
  await press("Refresh updates");
  expect(node.textContent).not.toContain("Live music");
  profile.briefingPreferences.muteAll = false;
  await press("Refresh updates");
  expect(node.textContent).toContain("Live music");
  events = [];
  await act(async () => { window.dispatchEvent(new Event("pageshow")); });
  expect(node.textContent).not.toContain("Live music");
  state.user = "bob";
  state.read.mockClear();
  await act(async () => root.render(<NextNight saved={new Set(["venue-a"])} handle="bob" />));
  expect(node.querySelector<HTMLInputElement>("input")!.checked).toBe(false);
  expect(state.read).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});

it("checks the mutual save again before preview and never includes private rows", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.user = "alice";
  const node = document.body.appendChild(document.createElement("div"));
  const root = createRoot(node);
  const options = [{ venueId: "venue-a", venueName: "The Lamb" }, { venueId: "venue-b", venueName: "The Oak" }];
  let allowed = true;
  state.read.mockImplementation(async (url: string) => {
    if (url.includes("/been")) return Response.json({ count: 0, venues: [] });
    if (url.includes("/overlap")) return allowed ? Response.json({ topFive: [], wantToTry: options }) : new Response(null, { status: 403 });
    if (url.includes("saved-pubs")) return Response.json({ saved: [{ venueId: "venue-c", venueName: "Private pub", listType: "Want to Visit" }] });
    if (url.includes("wanted")) return Response.json({ status: "ready", wanteds: options.map((row) => ({ ...row, status: "open" })) });
    return Response.json({ status: "ready", entries: [] });
  });
  const shortlist = vi.fn(async () => Response.json({ options }));
  vi.stubGlobal("fetch", shortlist);
  await act(async () => root.render(<MyListClient tab="all" />));
  const form = node.querySelector("form")!;
  const input = form.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "bob");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => form.requestSubmit());
  const press = (name: string) => act(async () => [...node.querySelectorAll("button")].find((button) => button.textContent === name)!.click());
  await press("Choose together");
  expect(node.querySelector(".passportList")?.textContent).not.toContain("Private pub");
  await act(async () => node.querySelectorAll<HTMLInputElement>(".passportList input").forEach((box) => box.click()));
  allowed = false;
  await press("Preview vote");
  expect(shortlist).not.toHaveBeenCalled();
  expect(state.push).not.toHaveBeenCalled();
  allowed = true;
  await press("Preview vote");
  expect(state.push).toHaveBeenCalledWith("/plan?shortlist=1&comparison=venue-a%2Cvenue-b");
  await act(async () => root.unmount());
});
