// @vitest-environment jsdom

import { act } from "react";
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

let container: HTMLDivElement;
let root: Root;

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

describe("bounded pub price source", () => {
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
      "pub_price_attempted",
      "pint_drop_price_submitted",
    ]) {
      expect(sanitizeEvent(event, { venueId: "private", planId: "private", priceGbp: 5.5, token: "secret" }))
        .toEqual({ name: event, props: {} });
    }
  });
});
