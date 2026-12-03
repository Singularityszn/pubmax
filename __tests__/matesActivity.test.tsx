// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const network = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("@/lib/authedFetch", () => ({ authedActionFetch: network.read }));

import MatesActivity from "@/app/social/MatesActivity";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it.each([true, false, undefined, "true"])("displays only the server badge beside a Following price (%s)", async (verifiedContributor) => {
  network.read.mockResolvedValue(new Response(JSON.stringify({ items: [{
    id: "public-price", handle: "verified_mate", venueId: "pub", venueName: "The Lamb",
    venueMapUrl: "/map?sel=pub", drink: "Guinness", measure: "pint", priceGbp: 6.2,
    loggedAt: "2026-11-11T20:00:00.000Z", verifiedContributor,
  }, {
    kind: "challenge_finished", id: "challenge", handle: "verified_mate",
    challengeId: "red-lion", loggedAt: "2026-11-11T20:00:00.000Z", verifiedContributor: true,
  }] })));

  await act(async () => root.render(createElement(MatesActivity)));

  const rows = container.querySelectorAll(".rowListItem");
  expect(rows).toHaveLength(2);
  expect(rows[0]?.textContent).toContain("@verified_mate");
  expect(rows[0]?.textContent).toContain("£6.20");
  expect(rows[0]?.textContent?.includes("Verified Contributor")).toBe(verifiedContributor === true);
  expect(rows[1]?.textContent).not.toContain("Verified Contributor");
});
