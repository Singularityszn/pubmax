// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import NightCards from "@/components/night/NightCards";
import RecapDetail from "@/components/plan/RecapDetail";
import { recordCompletedNight } from "@/lib/morningReentry";

const planId = "11111111-1111-4111-8111-111111111111";
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const seen = vi.hoisted(() => ({ path: "/tonight", plan: {} as object }));
const auth = vi.hoisted(() => () => ({
  user: { id: "viewer" }, getCurrentUserId: () => "viewer", loading: false,
  supabaseAuthState: "authenticated", providerAuthState: "authenticated", accountRevision: 1,
}));
vi.mock("next/navigation", () => ({ usePathname: () => seen.path, useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next/dynamic", () => ({ default: () => () => "Tonight card" }));
vi.mock("@/components/auth/authContext", () => ({ useAuth: auth }));
vi.mock("@/components/night/useOwnedActivePlan", () => ({ useOwnedActivePlan: () => seen.plan }));

const stop = { position: 0, venueId: "venue-yhodj6", venueName: "The Alexandra" };
const completedAt = ago(9);
let kept: object;
const recap = () => Response.json({
  visibility: "member", completed: true, stopCount: 1,
  blank: { version: 1, planId, completionId: "completion-1", title: "Night out", ending: "get_home", completedAt, routeRevision: 1, savedAt: completedAt, stops: [{ ...stop, caption: "" }] },
  view: { title: "Night out", completedAt, route: [stop], pints: [], photos: [], ending: null, guardian: null, closingLine: "Home.",
    stats: { stopCount: 1, pintCount: 0, totalGbp: null, cheapestPintGbp: null } },
  kept,
  night: { startTime: ago(12), mates: [], drink: "Pints", picksPence: null, distance: null, stops: [{ ...stop, visited: true, imageUrl: null, pickPence: null }] },
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  seen.plan = { id: planId, startTime: ago(12), stopIndex: 0 };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => String(url).endsWith("/recap") ? recap() : Response.json({}, { status: 404 })));
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("keeps the Tonight card on Tonight the morning after", async () => {
  recordCompletedNight({ planId, completedAt, title: "Night out", version: 1 });
  await act(async () => root.render(<NightCards showMorning showPrompts />));
  expect(host.textContent).toBe("Tonight card");
});

it("keeps a half-written favourite when an album arrives, and shows a changed note without a reload", async () => {
  const comeBack = () => act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  kept = { memoryId: null, storyId: null, words: null, draft: null };
  await act(async () => root.render(<RecapDetail planId={planId} />));
  await act(async () => [...host.querySelectorAll("button")].find((button) => button.textContent === "Favourite moment")!.click());
  host.querySelector("textarea")!.value = "Half a note";
  kept = { memoryId: null, storyId: "album-1", words: null, draft: null };
  await comeBack();
  expect(host.querySelector("textarea")?.value).toBe("Half a note");
  expect(host.textContent).toContain("Open album");
  for (const caption of ["First", "Changed"]) {
    kept = { memoryId: "memory", storyId: "album-1", words: { title: "Night out", captions: [caption] }, draft: null };
    await comeBack();
    expect(host.querySelector(".recapNight__note")?.textContent).toContain(caption);
  }
});
