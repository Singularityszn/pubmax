// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import InviteMeetingChange from "@/components/plan/InviteMeetingChange";

it.each([
  ["venue-b", "2026-12-05T19:00:00.000Z", "The meeting point changed."],
  ["venue-a", "2026-12-05T20:00:00.000Z", "The meeting time changed."],
  ["venue-b", "2026-12-05T20:00:00.000Z", "The meeting point and time changed."],
])("alerts a returning guest to meeting changes", async (venueId, startTime, expected) => {
  const container = document.createElement("div");
  const first = createRoot(container);
  const time = "2026-12-05T19:00:00.000Z";
  try {
    await act(async () => first.render(<InviteMeetingChange planId="plan-a" venueId="venue-a" startTime={time} />));
    expect(container.querySelector("[role=status]")).toBeNull();
  } finally {
    await act(async () => first.unmount());
  }
  sessionStorage.clear();
  const second = createRoot(container);
  try {
    await act(async () => second.render(<InviteMeetingChange planId="plan-a" venueId={venueId} startTime={startTime} />));
    expect(container.querySelector("[role=status]")?.textContent).toBe(expected);
  } finally {
    await act(async () => second.unmount());
    localStorage.clear();
  }
});
