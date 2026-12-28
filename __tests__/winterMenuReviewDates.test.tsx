// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { PubHappyHour } from "@/components/offers/PubHappyHour";
import { untimedBranchOffers } from "@/lib/branchSpecialOffers";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("dates the Railway Inn mocktail image separately from its older winter page", async () => {
  const venueId = "venue-uk-w328764736";
  const branch = untimedBranchOffers(venueId);
  expect(branch).toBeDefined();
  // The map sheet loads this branch from a numbered offer pack.
  vi.stubGlobal("fetch", async (url: string) => /^\/data\/offers\/\d+\.json(?:\?|$)/.test(url)
    ? Response.json({ [venueId]: { branch } })
    : new Response(null, { status: 404 }));
  vi.useFakeTimers();
  const host = document.createElement("div");
  const root = createRoot(host);
  const winter = "https://www.therailwaywesterfield.co.uk/winter-cocktails-menu/";
  const mocktails = "https://www.therailwaywesterfield.co.uk/wp-content/uploads/2026/11/Christmas-Mocktail-Menu_1.jpg";
  async function visit(date: string) {
    vi.setSystemTime(new Date(date));
    await act(async () => root.render(<PubHappyHour key={date} venueId={venueId} />));
    await act(async () => { vi.advanceTimersByTime(1); });
  }
  try {
    await visit("2026-12-26T12:00:00Z");
    expect(host.textContent).toContain("Christmas drinks menu from £5");
    expect(host.textContent).not.toContain("Gingerbread Sparkle");
    await visit("2026-12-27T10:00:00Z");
    expect(host.textContent).toContain("Gingerbread Sparkle £5");
    expect(host.querySelector(`a[href="${winter}"]`)).not.toBeNull();
    expect(host.querySelector(`a[href="${mocktails}"]`)).not.toBeNull();
    expect(host.textContent).not.toMatch(/on now|add to calendar/i);
    await visit("2027-01-22T12:00:00Z");
    expect(host.textContent).not.toContain("Christmas drinks menu from £5");
    expect(host.textContent).toContain("Confirm availability");
    await visit("2027-01-29T12:00:00Z");
    expect(host.textContent).toBe("");
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
