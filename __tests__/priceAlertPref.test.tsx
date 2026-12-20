// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  owns: true,
  userId: "account-a" as string | null,
  sessionPhase: null as "unresolved" | null,
  next: null as string | null,
  pushSupport: "supported" as "supported" | "unsupported" | "blocked",
  register: vi.fn(),
  fetch: vi.fn(),
}));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ user: fixture.userId ? { id: fixture.userId } : null }) }));
vi.mock("@/components/auth/useViewerSession", () => ({ useViewerSession: () => {
  const phase = fixture.sessionPhase ?? (fixture.userId ? "signed-in" : "signed-out");
  return { phase, signedIn: phase === "signed-in", signedOut: phase === "signed-out", unresolved: phase === "unresolved" };
} }));
vi.mock("@/components/auth/SignInButton", () => ({ default: ({ next }: { next?: string }) => {
  fixture.next = next ?? null;
  return createElement("button", { type: "button", "data-next": next }, "Sign in");
} }));
vi.mock("@/lib/webPush", () => ({ registerWebPush: fixture.register, webPushSupport: () => fixture.pushSupport }));
vi.mock("@/lib/nativePlatform", () => ({ isNativeApp: () => false }));
vi.mock("@/lib/authedFetch", async (original) => ({ ...(await original<typeof import("@/lib/authedFetch")>()), authedActionFetch: fixture.fetch }));
vi.mock("@/lib/authProviderRevision", async (original) => ({ ...(await original<typeof import("@/lib/authProviderRevision")>()), providerOwnsSession: () => fixture.owns }));

import PriceAlertPref, { PriceAlertOffer } from "@/components/profile/PriceAlertPref";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("shows that a saved pending alert has not started yet", async () => {
  fixture.owns = true;
  fixture.userId = "account-a";
  fixture.pushSupport = "supported";
  fixture.fetch.mockReset().mockResolvedValue(new Response(JSON.stringify({ enabled: true, area: "camden", thresholdPence: 500, status: "pending" })));
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => { root.render(createElement(PriceAlertPref)); });
    expect(container.querySelector('[role="status"]')?.textContent).toBe("Alert setup is pending.");
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it("retries a failed read before offering changes to the saved alert", async () => {
  fixture.owns = true;
  fixture.userId = "account-a";
  fixture.pushSupport = "supported";
  fixture.fetch.mockReset()
    .mockResolvedValueOnce(Response.json({}, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ enabled: true, area: "camden", thresholdPence: 500, status: "active" }))
    .mockResolvedValueOnce(Response.json({ enabled: false }));
  const container = document.createElement("div");
  const root = createRoot(container);
  const button = (name: string) => [...container.querySelectorAll("button")].find((item) => item.textContent === name);
  try {
    await act(async () => root.render(createElement(PriceAlertPref)));
    expect(button("Turn alert on")).toBeUndefined();
    await act(async () => button("Try again")!.click());
    expect(container.querySelector("select")?.value).toBe("camden");
    await act(async () => button("Turn off")!.click());
    expect(container.querySelector('[role="status"]')?.textContent).toBe("Price alert off.");
    expect(fixture.fetch.mock.calls.map(([, options]) => options.method ?? "GET")).toEqual(["GET", "GET", "POST"]);
  } finally {
    await act(async () => root.unmount());
  }
});

it("saves an alert with the fixed £5 threshold", async () => {
  fixture.owns = true;
  fixture.userId = "account-a";
  fixture.pushSupport = "supported";
  fixture.register.mockReset().mockResolvedValue("device-a");
  fixture.fetch.mockReset().mockImplementation(async (_url, init) => new Response(JSON.stringify(init?.method === "POST" ? { enabled: true, area: "camden", thresholdPence: 500, status: "pending" } : { enabled: false })));
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => { root.render(createElement(PriceAlertPref)); });
    const area = container.querySelector("select")!;
    await act(async () => {
      area.value = "camden";
      area.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => { [...container.querySelectorAll("button")].find((button) => button.textContent === "Turn alert on")!.click(); });
    const writes = fixture.fetch.mock.calls.filter(([, init]) => init?.method === "POST");
    expect(writes).toHaveLength(1);
    expect(JSON.parse(writes[0]![1].body)).toEqual({ area: "camden", thresholdPence: 500, token: "device-a" });
    expect(container.querySelector('[role="status"]')?.textContent).toBe("Alert setup is pending.");
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it("does not save an alert to another account when registration finishes after a switch", async () => {
  fixture.owns = true;
  fixture.userId = "account-a";
  fixture.pushSupport = "supported";
  fixture.fetch.mockReset().mockResolvedValue(new Response(JSON.stringify({ enabled: false })));
  let finish!: (value: string) => void;
  fixture.register.mockReset().mockImplementation(() => new Promise<string>((resolve) => { finish = resolve; }));
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => { root.render(createElement(PriceAlertPref)); });
  const select = container.querySelector("select")!;
  await act(async () => { select.value = "camden"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await act(async () => { [...container.querySelectorAll("button")].find((button) => button.textContent === "Turn alert on")!.click(); });
  fixture.owns = false;
  await act(async () => { finish("device-a"); });
  expect(fixture.fetch.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(0);
  await act(async () => root.unmount());
  container.remove();
});

it("asks a guest to choose an area and returns to the same pub without requesting push", async () => {
  fixture.userId = null;
  fixture.sessionPhase = null;
  fixture.pushSupport = "supported";
  fixture.next = null;
  fixture.register.mockReset();
  fixture.fetch.mockReset();
  const container = document.createElement("div");
  const root = createRoot(container);
  const button = (name: string) => [...container.querySelectorAll("button")].find((item) => item.textContent === name);
  try {
    await act(async () => root.render(createElement(PriceAlertOffer, { venueId: "venue-11wwbzz", venueName: "The Elephants Head" })));
    await act(async () => button("Tell me about pints under £5")!.click());
    expect(button("Sign in")).toBeUndefined();

    const area = container.querySelector("select")!;
    await act(async () => { area.value = "camden"; area.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(fixture.next).toBe("/map?sel=venue-11wwbzz&priceAlert=1&priceAlertArea=camden");
    expect(container.textContent).toContain("return to The Elephants Head with Camden selected");
    expect(container.textContent).toContain("alert stays off until you choose Turn alert on");
    expect(fixture.register).not.toHaveBeenCalled();
    expect(fixture.fetch).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it("waits for the live session before showing a guest sign-in door", async () => {
  fixture.userId = null;
  fixture.sessionPhase = "unresolved";
  fixture.pushSupport = "supported";
  fixture.next = null;
  const container = document.createElement("div");
  const root = createRoot(container);
  const button = (name: string) => [...container.querySelectorAll("button")].find((item) => item.textContent === name);
  try {
    await act(async () => root.render(createElement(PriceAlertOffer, { venueId: "venue-11wwbzz", venueName: "The Elephants Head" })));
    await act(async () => button("Tell me about pints under £5")!.click());
    expect(container.textContent).toContain("Checking your account…");
    expect(button("Sign in")).toBeUndefined();
    expect(container.querySelector("select")).toBeNull();
  } finally {
    fixture.sessionPhase = null;
    await act(async () => root.unmount());
    container.remove();
  }
});

it("returns with the chosen area but leaves the alert off until a signed-in opt-in", async () => {
  fixture.userId = "account-a";
  fixture.owns = true;
  fixture.pushSupport = "supported";
  fixture.register.mockReset();
  fixture.fetch.mockReset().mockResolvedValue(Response.json({ enabled: false }));
  const container = document.createElement("div");
  const root = createRoot(container);
  const button = (name: string) => [...container.querySelectorAll("button")].find((item) => item.textContent === name);
  try {
    await act(async () => root.render(createElement(PriceAlertOffer, { venueId: "venue-11wwbzz", venueName: "The Elephants Head", returnArea: "camden" })));
    expect(container.querySelector("select")?.value).toBe("camden");
    expect(button("Turn alert on")).toBeDefined();
    expect(fixture.register).not.toHaveBeenCalled();
    expect(fixture.fetch.mock.calls.map(([, options]) => options.method ?? "GET")).toEqual(["GET"]);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it("keeps an existing alert area when a return names another one", async () => {
  fixture.userId = "account-a";
  fixture.pushSupport = "supported";
  fixture.fetch.mockReset().mockResolvedValue(Response.json({ enabled: true, area: "shoreditch", thresholdPence: 500, status: "active" }));
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(createElement(PriceAlertOffer, { venueId: "venue-11wwbzz", venueName: "The Elephants Head", returnArea: "camden" })));
    expect(container.querySelector("select")?.value).toBe("shoreditch");
    expect(container.textContent).toContain("one alert per selected area each London calendar day");
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it("explains the price trigger, area centre, approximate range and daily limit", async () => {
  fixture.userId = null;
  fixture.sessionPhase = null;
  fixture.pushSupport = "supported";
  const container = document.createElement("div");
  const root = createRoot(container);
  const button = (name: string) => [...container.querySelectorAll("button")].find((item) => item.textContent === name);
  try {
    await act(async () => root.render(createElement(PriceAlertOffer, { venueId: "venue-11wwbzz", venueName: "The Elephants Head" })));
    await act(async () => button("Tell me about pints under £5")!.click());
    const area = container.querySelector("select")!;
    await act(async () => { area.value = "camden"; area.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(container.textContent).toContain("new pint prices below £5 in Camden");
    expect(container.textContent).toContain("estimated 10-minute walk from its centre");
    expect(container.textContent).toContain("not a routed walk");
    expect(container.textContent).toContain("one alert per selected area each London calendar day");
    expect(container.textContent).toContain("not your live location");
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it("cancels a guest offer without reading or changing the preference", async () => {
  fixture.userId = null;
  fixture.sessionPhase = null;
  fixture.pushSupport = "supported";
  fixture.register.mockReset();
  fixture.fetch.mockReset();
  const container = document.createElement("div");
  const root = createRoot(container);
  const button = (name: string) => [...container.querySelectorAll("button")].find((item) => item.textContent === name);
  try {
    await act(async () => root.render(createElement(PriceAlertOffer, { venueId: "venue-11wwbzz", venueName: "The Elephants Head" })));
    await act(async () => button("Tell me about pints under £5")!.click());
    const area = container.querySelector("select")!;
    await act(async () => { area.value = "camden"; area.dispatchEvent(new Event("change", { bubbles: true })); });
    await act(async () => button("Close alert options")!.click());
    expect(container.querySelector("select")).toBeNull();
    expect(fixture.register).not.toHaveBeenCalled();
    expect(fixture.fetch).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it.each([
  ["unsupported", "Price alerts need a browser that supports notifications."],
  ["blocked", "Notifications are blocked in this browser."],
] as const)("keeps Want to Visit available when notifications are %s", async (support, message) => {
  fixture.userId = "account-a";
  fixture.sessionPhase = null;
  fixture.owns = true;
  fixture.pushSupport = support;
  fixture.register.mockReset();
  fixture.fetch.mockReset().mockResolvedValue(Response.json({ enabled: false }));
  const container = document.createElement("div");
  const root = createRoot(container);
  const button = (name: string) => [...container.querySelectorAll("button")].find((item) => item.textContent === name);
  try {
    await act(async () => root.render(createElement(PriceAlertOffer, { venueId: "venue-11wwbzz", venueName: "The Elephants Head", returnArea: "camden" })));
    await act(async () => button("Turn alert on")!.click());
    expect(fixture.register).not.toHaveBeenCalled();
    expect(fixture.fetch.mock.calls.filter(([, options]) => options.method === "POST")).toHaveLength(0);
    expect(container.textContent).toContain(message);
    expect(container.textContent).toContain("save pubs to Want to Visit");
  } finally {
    fixture.pushSupport = "supported";
    await act(async () => root.unmount());
    container.remove();
  }
});

it("keeps Want to Visit available when notification setup is cancelled", async () => {
  fixture.userId = "account-a";
  fixture.sessionPhase = null;
  fixture.owns = true;
  fixture.pushSupport = "supported";
  fixture.register.mockReset().mockResolvedValue(null);
  fixture.fetch.mockReset().mockResolvedValue(Response.json({ enabled: false }));
  const container = document.createElement("div");
  const root = createRoot(container);
  const button = (name: string) => [...container.querySelectorAll("button")].find((item) => item.textContent === name);
  try {
    await act(async () => root.render(createElement(PriceAlertOffer, { venueId: "venue-11wwbzz", venueName: "The Elephants Head", returnArea: "camden" })));
    await act(async () => button("Turn alert on")!.click());
    expect(fixture.register).toHaveBeenCalledTimes(1);
    expect(fixture.fetch.mock.calls.filter(([, options]) => options.method === "POST")).toHaveLength(0);
    expect(container.textContent).toContain("Notification setup did not finish");
    expect(container.textContent).toContain("save pubs to Want to Visit");
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
