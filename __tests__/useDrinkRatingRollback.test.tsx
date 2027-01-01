// @vitest-environment jsdom
// A vote that fails to save must not stay on screen as if it had (CMP-8).
// `rate` shows the vote at once, so a failure has to put the previous vote
// back, and must not undo a newer vote that landed while it was in flight.
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import DrinkRowMain from "@/components/drinks/DrinkRowMain";
import type { RatingSummary } from "@/lib/ratings";
import { useDrinkRating, type DrinkRatingState } from "@/components/ratings/useDrinkRating";

const client = vi.hoisted(() => ({
  postRating: vi.fn(),
  fetchRatingSummary: vi.fn<(_kind: string, _ref: string) => Promise<RatingSummary | null>>(async () => null),
  rememberHandle: vi.fn(),
  storedHandle: vi.fn(() => "quiz-night"),
}));
vi.mock("@/components/ratings/ratingsClient", () => client);

const SUMMARY = { shown: false, average: null } as unknown as RatingSummary;

let host: HTMLDivElement;
let root: Root;
let state: DrinkRatingState;
const captureState = (next: DrinkRatingState) => {
  state = next;
};

// Hands each committed render's state to the test through a callback.
function Harness({ onState }: { onState: (next: DrinkRatingState) => void }) {
  const rating = useDrinkRating("drink-1", "venue-1");
  useEffect(() => {
    onState(rating);
  });
  return null;
}

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  client.postRating.mockReset();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root.render(createElement(Harness, { onState: captureState }));
  });
  expect(state.handle).toBe("quiz-night");
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it("keeps previous pint scores readable without pooling them or moving the voting target", async () => {
  const drink = {
    id: "drink-item-efe8eac29b3f55a2", name: "ROCKSHORE LAGER", category: "beer" as const,
    servingSize: "pint", priceGbp: 7.3, provenance: { source: "bar", licence: "Menu facts", observedAt: "2026-12-25" },
    previousRatings: [{ id: "drink-item-dcd9f5618cb4a141", name: "Rockshore" }, { id: "unrated", name: "Unrated" }],
  };
  const venueId = "venue-ie-w696901408";
  client.fetchRatingSummary.mockClear();
  client.fetchRatingSummary.mockImplementation(async (_kind, ref) => {
    if (ref === drink.previousRatings[0]!.id) return { shown: true, average: 4.5, bayesian: 4, count: 12 };
    return { shown: false, average: 2.5, bayesian: 3, count: 7 };
  });
  await act(async () => root.render(createElement(DrinkRowMain, { drink, meta: "", venueId })));
  expect(host.querySelector(".ratingCount")).toBeNull();
  await act(async () => host.querySelector<HTMLButtonElement>(".drinkDisclosure")!.click());
  expect(client.fetchRatingSummary).toHaveBeenCalledWith("drink", drink.previousRatings[0]!.id);
  expect(host.querySelector(".drinkRowDetail")!.textContent).toContain("Rockshore");
  expect(host.querySelector(".drinkRowDetail")!.textContent).toContain("4.5");
  expect(host.querySelector(".drinkRowDetail")!.textContent).toContain("12");
  expect(host.textContent).not.toContain("Unrated");
  expect(host.querySelectorAll(".drinkRateAction")).toHaveLength(1);
  expect(client.postRating).not.toHaveBeenCalled();
  client.postRating.mockResolvedValueOnce(SUMMARY);
  await act(async () => host.querySelector<HTMLButtonElement>(".drinkRateAction")!.click());
  const slider = host.querySelector<HTMLElement>('[role="slider"]')!;
  for (const key of ["End", "Enter"]) {
    await act(async () => { slider.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
  }
  expect(client.postRating).toHaveBeenCalledTimes(1);
  expect(client.postRating).toHaveBeenCalledWith(expect.objectContaining({ ref: drink.id, venueId, rating: 5 }));
  client.fetchRatingSummary.mockResolvedValue(null);
});

describe("useDrinkRating's optimistic vote", () => {
  it("puts the previous vote back when the save fails", async () => {
    client.postRating.mockResolvedValueOnce(SUMMARY);
    await act(async () => state.rate(4));
    expect(state.myRating).toBe(4);

    client.postRating.mockRejectedValueOnce(new Error("Couldn't save your rating. Try again."));
    await act(async () => state.rate(2));
    expect(state.myRating).toBe(4);
    expect(state.error).toBe("Couldn't save your rating. Try again.");
  });
});
