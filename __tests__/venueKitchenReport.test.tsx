// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const viewer = vi.hoisted(() => ({ signedIn: true }));
const fetchMock = vi.hoisted(() => vi.fn<typeof import("@/lib/authedFetch").authedActionFetch>());

vi.mock("@/components/auth/useViewerSession", () => ({
  useViewerSession: () => viewer,
}));
vi.mock("@/lib/authedFetch", () => ({
  authedActionFetch: fetchMock,
}));

import VenueKitchenReport from "@/components/map/inspector/VenueKitchenReport";
import { KITCHEN_REPORTED_LINE } from "@/lib/kitchenReports";

let container: HTMLDivElement;
let root: Root | null = null;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  viewer.signedIn = true;
  fetchMock.mockReset();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  container.remove();
  vi.unstubAllGlobals();
});

describe("the kitchen taps on the food row", () => {
  const T = Date.now();
  function stubRead(report: unknown) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json(200, { status: "ready", report })),
    );
  }

  async function renderKitchen() {
    await act(async () => {
      root?.render(createElement(VenueKitchenReport, { venueId: "venue-crown" }));
    });
  }

  it("prints the read to a signed-out reader with no buttons", async () => {
    viewer.signedIn = false;
    stubRead({
      id: "k1",
      venueId: "venue-crown",
      state: "open",
      reportedAt: new Date(T - 20 * 60_000).toISOString(),
      handle: "alice",
      confirmed: true,
    });
    await renderKitchen();
    expect(container.textContent).toContain("Kitchen open, said @alice 20 min ago, confirmed by one other");
    expect(container.querySelectorAll("button")).toHaveLength(0);
  });

  it("renders nothing to a signed-out reader when there is no fresh word", async () => {
    viewer.signedIn = false;
    stubRead(null);
    await renderKitchen();
    expect(container.innerHTML).toBe("");
  });

  it("offers a signed-in reader both words and thanks a report", async () => {
    stubRead(null);
    await renderKitchen();
    const labels = [...container.querySelectorAll("button")].map((b) => b.textContent);
    expect(labels).toEqual(["Still serving", "Kitchen closed"]);
    fetchMock.mockResolvedValueOnce(
      json(200, {
        outcome: "reported",
        report: { id: "k2", venueId: "venue-crown", state: "closed", reportedAt: new Date().toISOString(), handle: "bob", confirmed: false },
      }),
    );
    await act(async () => container.querySelectorAll("button")[1]?.click());
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/kitchen-reports",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ venueId: "venue-crown", state: "closed" }) }),
      { requiresIdentity: true },
    );
    expect(container.textContent).toContain("Kitchen closed, said @bob just now");
    expect(container.textContent).toContain(KITCHEN_REPORTED_LINE);
  });

  it("prints the server's line on 409", async () => {
    stubRead(null);
    await renderKitchen();
    fetchMock.mockResolvedValueOnce(json(409, { error: "Somebody else has to confirm it.", code: "OWN_KITCHEN_REPORT" }));
    await act(async () => container.querySelectorAll("button")[0]?.click());
    expect(container.textContent).toContain("Somebody else has to confirm it.");
  });
});
