// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  auth: { user: null as { id: string } | null, handle: null as string | null, accountRevision: 0 },
  session: { phase: "unresolved", signedIn: false, signedOut: false, unresolved: true },
  trackEvent: vi.fn(),
}));

vi.mock("@/components/auth/authContext", () => ({ useAuth: () => state.auth }));
vi.mock("@/components/auth/useViewerSession", () => ({ useViewerSession: () => state.session }));
vi.mock("@/lib/analytics", () => ({ trackEvent: state.trackEvent }));

import { sanitizeEvent } from "@/lib/analyticsEvents";
import PubComparisonResults from "@/components/tools/PubComparisonResults";
import PubComparisonShare from "@/components/tools/PubComparisonShare";
import type { PubComparisonResponse, PubComparisonResultVenue } from "@/lib/pubComparison";

const venues: PubComparisonResultVenue[] = ["a", "b"].map((id) => ({
  id: `venue-${id}`,
  name: `The Crown ${id}`,
  address: `${id} Street`,
  borough: "Islington",
  items: [],
  knownSubtotalPence: 500,
  totalPence: 500,
  walk: { status: "not-requested", minutes: null, method: null, timing: null },
  mapHref: `/map?sel=venue-${id}`,
}));

function result(completeVenueCount: number, shownVenues = venues): PubComparisonResponse {
  return { status: "ready", completeVenueCount, meetingPoint: null, venues: shownVenues };
}

let container: HTMLDivElement;
let root: Root;

async function renderResults(value: PubComparisonResponse) {
  await act(async () => root.render(createElement(PubComparisonResults, { result: value })));
}

async function renderShare(shownVenues = venues) {
  await act(async () => root.render(createElement(PubComparisonShare, { venues: shownVenues })));
}

async function click(label: string) {
  const button = [...container.querySelectorAll("button")].find((node) => node.textContent?.trim() === label);
  expect(button, label).toBeTruthy();
  await act(async () => button?.click());
}

function callsFor(name: string) {
  return state.trackEvent.mock.calls.filter(([event]) => event === name);
}

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  state.auth = { user: null, handle: null, accountRevision: 0 };
  state.session = { phase: "unresolved", signedIn: false, signedOut: false, unresolved: true };
  state.trackEvent.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe("guest comparison conversion events", () => {
  it("counts one complete result view after the session resolves to signed out", async () => {
    const complete = result(2);
    await renderResults(complete);
    expect(callsFor("pub_comparison_guest_result_viewed")).toHaveLength(0);

    state.session = { phase: "signed-out", signedIn: false, signedOut: true, unresolved: false };
    await renderResults(complete);
    await renderResults(complete);

    expect(callsFor("pub_comparison_guest_result_viewed")).toHaveLength(1);
  });

  it("does not recast a signed-in result or preview as a guest view after sign-out", async () => {
    state.session = { phase: "signed-in", signedIn: true, signedOut: false, unresolved: false };
    const complete = result(2);
    await renderResults(complete);
    state.session = { phase: "signed-out", signedIn: false, signedOut: true, unresolved: false };
    await renderResults(complete);

    state.session = { phase: "signed-in", signedIn: true, signedOut: false, unresolved: false };
    await renderShare();
    await click("Let my mates choose");
    state.session = { phase: "signed-out", signedIn: false, signedOut: true, unresolved: false };
    await renderShare();

    expect(callsFor("pub_comparison_guest_result_viewed")).toHaveLength(0);
    expect(callsFor("plan_shortlist_guest_previewed")).toHaveLength(0);
  });

  it("does not count a preview if an unresolved session answers signed in before sign-out", async () => {
    await renderShare();
    await click("Let my mates choose");

    state.session = { phase: "signed-in", signedIn: true, signedOut: false, unresolved: false };
    await renderShare();
    state.session = { phase: "signed-out", signedIn: false, signedOut: true, unresolved: false };
    await renderShare();

    expect(callsFor("plan_shortlist_guest_previewed")).toHaveLength(0);
  });

  it("does not count an incomplete comparison as a useful guest result", async () => {
    state.session = { phase: "signed-out", signedIn: false, signedOut: true, unresolved: false };
    await renderResults(result(1));

    expect(callsFor("pub_comparison_guest_result_viewed")).toHaveLength(0);
  });

  it("does not count a result that resolves to signed in before the viewer signs out", async () => {
    const complete = result(2);
    await renderResults(complete);

    state.session = { phase: "signed-in", signedIn: true, signedOut: false, unresolved: false };
    await renderResults(complete);
    state.session = { phase: "signed-out", signedIn: false, signedOut: true, unresolved: false };
    await renderResults(complete);

    expect(callsFor("pub_comparison_guest_result_viewed")).toHaveLength(0);
  });

  it("counts a replacement result once and rejects totals that are marked complete but missing", async () => {
    state.session = { phase: "signed-out", signedIn: false, signedOut: true, unresolved: false };
    await renderResults(result(2));
    await renderResults(result(2));
    expect(callsFor("pub_comparison_guest_result_viewed")).toHaveLength(2);

    await renderResults(result(2, [venues[0]!, { ...venues[1]!, totalPence: null }]));
    expect(callsFor("pub_comparison_guest_result_viewed")).toHaveLength(2);
  });

  it("counts a guest vote preview once each time it opens for eligible results", async () => {
    await renderShare();
    await click("Let my mates choose");
    expect(callsFor("plan_shortlist_guest_previewed")).toHaveLength(0);

    state.session = { phase: "signed-out", signedIn: false, signedOut: true, unresolved: false };
    await renderShare();
    await renderShare();
    expect(callsFor("plan_shortlist_guest_previewed")).toHaveLength(1);

    await click("Let my mates choose");
    await click("Let my mates choose");
    expect(callsFor("plan_shortlist_guest_previewed")).toHaveLength(2);
  });

  it("does not count a guest preview when fewer than two venues have complete totals", async () => {
    state.session = { phase: "signed-out", signedIn: false, signedOut: true, unresolved: false };
    await renderShare([venues[0]!, { ...venues[1]!, totalPence: null }]);
    await click("Let my mates choose");
    expect(callsFor("plan_shortlist_guest_previewed")).toHaveLength(0);
  });
});

describe("bounded pub price source", () => {
  it("requires a closed source and keeps pub prices separate from work spot prices", () => {
    expect(sanitizeEvent("price_submitted", { category: "beer", source: "pub" })).toEqual({
      name: "price_submitted", props: { category: "beer", source: "pub" },
    });
    expect(sanitizeEvent("price_submitted", { category: "soft-drink", source: "food_place" })).toEqual({
      name: "price_submitted", props: { category: "soft-drink", source: "food_place" },
    });
    expect(sanitizeEvent("price_submit_outcome", { category: "beer", outcome: "trusted", source: "pub" })).toEqual({
      name: "price_submit_outcome", props: { category: "beer", outcome: "trusted", source: "pub" },
    });
    expect(sanitizeEvent("price_submitted", { category: "beer" })).toBeNull();
    expect(sanitizeEvent("price_submit_outcome", { category: "beer", outcome: "trusted" })).toBeNull();
    expect(sanitizeEvent("price_submitted", { category: "beer", source: "unknown" })).toBeNull();
  });

  it("keeps conversion and Pint Drop events free of identifiers and details", () => {
    for (const event of [
      "pub_comparison_guest_result_viewed",
      "plan_shortlist_guest_previewed",
      "plan_shortlist_auth_requested",
      "pint_drop_price_selected",
      "pint_drop_price_sign_in_clicked",
      "pint_drop_price_restored",
      "pint_drop_price_attempted",
      "pub_price_selected",
      "pub_price_sign_in_started",
      "pub_price_saved_on_phone",
      "pub_price_posted_after_sign_in",
      "pub_price_attempted",
      "pint_drop_price_submitted",
    ]) {
      expect(sanitizeEvent(event, { venueId: "private", planId: "private", priceGbp: 5.5, token: "secret" }))
        .toEqual({ name: event, props: {} });
    }
  });
});
