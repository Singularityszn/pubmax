// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import InviteMeetingChange from "@/components/plan/InviteMeetingChange";

it("alerts a returning guest when the same invite now meets at another venue", async () => {
  const container = document.createElement("div");
  const first = createRoot(container);
  const time = "2026-12-05T19:00:00.000Z";
  try {
    await act(async () => first.render(<InviteMeetingChange planId="plan-a" venueId="venue-a" startTime={time} />));
    expect(container.querySelector("[role=status]")).toBeNull();
  } finally {
    await act(async () => first.unmount());
  }
  const second = createRoot(container);
  try {
    await act(async () => second.render(<InviteMeetingChange planId="plan-a" venueId="venue-b" startTime={time} />));
    expect(container.querySelector("[role=status]")?.textContent).toBe("The meeting point changed.");
  } finally {
    await act(async () => second.unmount());
    sessionStorage.clear();
  }
});
