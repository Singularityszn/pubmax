// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

import MyListClient from "@/app/social/list/MyListClient";

const api = vi.hoisted(() => ({ read: vi.fn(), json: vi.fn() }));
vi.mock("@/lib/authedFetch", async (original) => ({
  ...(await original<typeof import("@/lib/authedFetch")>()),
  authedActionFetch: api.read,
  authedActionJson: api.json,
}));
vi.mock("@/lib/savedPubs", () => ({ fetchSavedForHandle: async () => [] }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ accountRevision: 1 }) }));
vi.mock("@/components/auth/useViewerHandle", () => ({ useViewerHandle: () => "me" }));
vi.mock("@/components/auth/usePublicProfileCard", () => ({ usePublicProfileCard: () => null }));
vi.mock("@/components/profile/PassportData", () => ({
  usePassportRead: () => ({ status: "ready", body: { venues: [] }, retry: () => {} }),
}));
vi.mock("@/components/media/useVisibleVenuePhoto", () => ({ useVisibleVenue: () => undefined, useVisibleVenuePhoto: () => undefined }));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("@/components/social/SocialSectionTabs", () => ({ default: () => null }));

const entry = (venueId: string, venueName: string, place: number) =>
  ({ venueId, venueName, band: "loved", place, score: place === 1 ? 10 : 6.8, listedPrice: null });
const before = [entry("lamb", "Lamb and Flag", 1), entry("harp", "The Harp", 2)];
const swapped = [entry("harp", "The Harp", 1), entry("lamb", "Lamb and Flag", 2)];

afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ""; });

it("shows the saved order when you go back to the list before the save answers", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.read.mockImplementation(async () => Response.json({ entries: before }));
  let answer!: (value: unknown) => void;
  api.json.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  const node = document.body.appendChild(document.createElement("div"));
  const root = createRoot(node);
  const names = () => [...node.querySelectorAll('[aria-label="Pubs you ranked"] .rowListTitle')].map((title) => title.textContent);

  await act(async () => root.render(<MyListClient tab="been" ranking />));
  await act(async () => node.querySelectorAll<HTMLButtonElement>(".rankTwoCard")[1]!.click());
  expect(api.json).toHaveBeenCalledTimes(1);
  await act(async () => root.render(<MyListClient tab="been" />));
  expect(names()).toEqual(["Lamb and Flag", "The Harp"]);

  await act(async () => answer({ response: new Response(null, { status: 200 }), body: { entries: swapped } }));
  expect(names()).toEqual(["The Harp", "Lamb and Flag"]);
  await act(async () => root.unmount());
});
