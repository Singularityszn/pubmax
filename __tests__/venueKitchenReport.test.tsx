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
});
