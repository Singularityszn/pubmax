// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

import VenueWeatherRecommendations from "@/components/map/VenueWeatherRecommendations";

const authState = vi.hoisted(() => ({
  user: { id: "account-1" } as { id: string } | null,
  session: {
    access_token: "session-token",
    user: { id: "account-1" },
  } as { access_token: string; user: { id: string } } | null,
  handle: "night_owl" as string | null,
}));

vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({
    user: authState.user,
    session: authState.session,
    handle: authState.handle,
  }),
}));
vi.mock("@/lib/useStaggeredRead", () => ({ useStaggeredRead: () => true }));

beforeEach(() => {
  authState.user = { id: "account-1" };
  authState.session = {
    access_token: "session-token",
    user: { id: "account-1" },
  };
  authState.handle = "night_owl";
});

describe("VenueWeatherRecommendations", () => {
  it("opens the weather form from the compact action when no recommendations exist", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ weatherStatus: "available", matchingConditions: ["warm"], recommendations: [], degraded: false, truncated: false })));
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => root.render(createElement(VenueWeatherRecommendations, { venueId: "venue-1", venueName: "The Crown" })));
      expect(host.querySelector('textarea[name="reason"]')).toBeNull();
      const button = [...host.querySelectorAll("button")].find((item) => item.textContent === "Recommend for the weather");
      expect(button).toBeDefined();
      await act(async () => button!.click());
      expect(host.querySelectorAll('input[name="condition"]')).toHaveLength(5);
      expect(host.querySelector('textarea[aria-label="Why The Crown suits this weather"]')).not.toBeNull();
    } finally {
      await act(async () => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  });
});
