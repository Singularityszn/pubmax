// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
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

it.each([
  ["venue-b", "2026-12-05T19:00:00.000Z", "The meeting point changed."],
  ["venue-a", "2026-12-05T20:00:00.000Z", "The meeting time changed."],
  ["venue-b", "2026-12-05T20:00:00.000Z", "The meeting point and time changed."],
])("alerts a returning guest when storage rejects writes", async (venueId, startTime, expected) => {
  localStorage.setItem("pubmax:invite-meetings:v1", JSON.stringify([
    ["plan-a", "venue-a", "2026-12-05T19:00:00.000Z"],
  ]));
  const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("Storage full", "QuotaExceededError");
  });
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(<InviteMeetingChange planId="plan-a" venueId={venueId} startTime={startTime} />));
    expect(container.querySelector("[role=status]")?.textContent).toBe(expected);
  } finally {
    await act(async () => root.unmount());
    setItem.mockRestore();
    localStorage.clear();
  }
});

it("keeps the 100 most recently opened plans", async () => {
  const container = document.createElement("div");
  const render = async (planId: string, venueId: string) => {
    const root = createRoot(container);
    await act(async () => root.render(<InviteMeetingChange planId={planId} venueId={venueId} startTime="2026-12-05T19:00:00.000Z" />));
    const notice = container.querySelector("[role=status]")?.textContent;
    await act(async () => root.unmount());
    return notice;
  };
  try {
    for (let i = 0; i < 100; i++) await render(`plan-${i}`, "venue-a");
    expect(await render("plan-0", "venue-a")).toBeUndefined();
    await render("plan-100", "venue-a");
    expect(await render("plan-0", "venue-b")).toBe("The meeting point changed.");
    expect(await render("plan-2", "venue-b")).toBe("The meeting point changed.");
    expect(await render("plan-1", "venue-b")).toBeUndefined();
    expect(JSON.parse(localStorage.getItem("pubmax:invite-meetings:v1")!).length).toBe(100);
  } finally {
    localStorage.clear();
  }
});
