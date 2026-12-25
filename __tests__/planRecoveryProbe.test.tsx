/** @vitest-environment jsdom */

import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/plan",
  useRouter: () => ({ prefetch: () => Promise.resolve(), push: () => undefined, replace: () => undefined }),
  useSearchParams: () => new URLSearchParams(),
}));

import PlanComposer from "@/components/plan/PlanComposer";
import { ACTIVE_PLAN_KEY } from "@/lib/activePlan";
import { ASK_PLAN_DRAFT_STORAGE_KEY } from "@/lib/ask/types";
import { PLAN_CHAT_SENT_KEY } from "@/lib/planChatSent";
import { PLAN_COPIES_KEY } from "@/lib/planDeviceCopy";
import { writePlanDraftEnvelope } from "@/lib/planDraft";
import { createPlanIntakeDraft, skipRemainingPlanIntake } from "@/lib/planIntake";
import { writePlanningIntent } from "@/lib/planningIntent";
import { readOnboardingAlternative, switchOnboardingPlan } from "@/lib/planOnboardingRecoveryStorage";
import { rememberPlanReportLine } from "@/lib/planReportLine";

// The painted Plan form keeps its native early entry only while hydration
// will keep it mounted. Anything that may be recovered blocks it.

let host: HTMLElement | null = null;

afterEach(() => {
  host?.remove();
  host = null;
  window.history.replaceState(null, "", "/");
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.restoreAllMocks();
});

function button(label: string): HTMLButtonElement {
  return [...host!.querySelectorAll<HTMLButtonElement>("button")].find((candidate) => candidate.textContent === label)!;
}

function runScript(script: HTMLScriptElement) {
  expect(script).not.toBeNull();
  const currentScript = vi.spyOn(document, "currentScript", "get").mockReturnValue(script);
  try {
    new Function("window", "document", script.textContent!)(window, document);
  } finally {
    currentScript.mockRestore();
  }
}

function paint() {
  host = document.createElement("div");
  host.innerHTML = renderToString(createElement(PlanComposer));
  document.body.append(host);
  runScript(host.querySelector<HTMLScriptElement>("button[popovertarget] + script")!);
}

describe("the early Describe your night recovery probe", () => {
  it.each([
    ["a clean first visit", () => window.localStorage.setItem("theme", "night")],
    ["a host back after a saved plan", () => {
      rememberPlanReportLine("19024204-1103-4db9-a7ed-3be3c4c57d52", "Short walks: every leg is under 1.2 km.");
      for (const key of [ACTIVE_PLAN_KEY, PLAN_COPIES_KEY, PLAN_CHAT_SENT_KEY]) window.localStorage.setItem(key, "{}");
    }],
  ])("keeps the early button and the painted form for %s", (_, store) => {
    window.history.replaceState(null, "", "/plan");
    window.localStorage.clear();
    window.sessionStorage.clear();
    store();
    paint();
    runScript(host!.querySelector<HTMLScriptElement>(".planPaintedHold + script")!);
    expect(button("Describe your night").getAttribute("popovertarget")).toBe("plan-early-suggest");
    expect(host!.querySelector<HTMLElement>(".planPaintedHold")!.hidden).toBe(true);
  });

  it.each([
    "pubmaxx:plan-draft:v1", "pubmax:plan-draft:v2",
    "pubmaxx:plan-route-draft:v1", "pubmax:plan-route-draft:v2",
    "pubmax:plan-intake:v1", "pubmax:plan-onboarding-alternative:v1",
    "pubmax:ask-plan-draft:v1", "pubmax:planning-intent:v1",
    "PLAN-recovery",
  ])("blocks the early button for recovery key %s in either store", (key) => {
    window.history.replaceState(null, "", "/plan");
    for (const storage of [window.localStorage, window.sessionStorage]) {
      window.localStorage.clear();
      window.sessionStorage.clear();
      storage.setItem(key, "{}");
      paint();
      expect(button("Describe your night").hasAttribute("popovertarget")).toBe(false);
      host!.remove();
      host = null;
    }
  });

  it.each(["?describe=Clapham", "?query=Clapham", "?occasion=quiet", "?from=onboarding", "?unrelated=1"])(
    "blocks the early button for an address request %s", (search) => {
      window.localStorage.clear();
      window.sessionStorage.clear();
      window.history.replaceState(null, "", `/plan${search}`);
      paint();
      expect(button("Describe your night").hasAttribute("popovertarget")).toBe(false);
    },
  );

  // The approved recovery contract blocks native early input before hydration.
  it.each(["describe", "manual", "wizard", "completed"] as const)(
    "blocks early input when a saved %s draft exists before hydration", (mode) => {
      window.history.replaceState(null, "", "/plan");
      expect(writePlanDraftEnvelope({
        title: "Friday plan", creatorName: "Karan", startTime: "",
        conciergeQuery: "Quiet pints in Clapham", stops: [],
        ...(mode === "manual" || mode === "wizard" ? { entryMode: mode } : {}),
        ...(mode === "completed" ? { requestIntake: skipRemainingPlanIntake(createPlanIntakeDraft()) } : {}),
      }, "manual", window.sessionStorage).v2).toBe(true);
      paint();
      expect(button("Describe your night").hasAttribute("popovertarget")).toBe(false);
    },
  );

  it("blocks early input when a plan switch was interrupted before hydration", () => {
    window.history.replaceState(null, "", "/plan");
    writePlanDraftEnvelope({
      title: "Friday plan", creatorName: "Karan", startTime: "",
      conciergeQuery: "Quiet pints in Clapham", stops: [],
    }, "manual", window.sessionStorage);
    const blocked = {
      getItem: window.localStorage.getItem.bind(window.localStorage),
      setItem: () => { throw new Error("Interrupted switch"); },
      removeItem: () => { throw new Error("Interrupted switch"); },
    } as unknown as Storage;
    expect(switchOnboardingPlan(window.sessionStorage, blocked, "account-a")).toBe(false);
    expect(readOnboardingAlternative(window.sessionStorage, "account-a")?.phase).toBe("pending");
    paint();
    expect(button("Describe your night").hasAttribute("popovertarget")).toBe(false);
  });

  it("blocks early input when a held pub exists before hydration", () => {
    window.history.replaceState(null, "", "/plan");
    expect(writePlanningIntent({
      source: "near", cityId: "london", acceptedVenueId: "garden-shed",
      acceptedArea: { kind: "borough", name: "Merton" }, startsAt: null,
      displayEvidence: { kind: "directory", observedAt: null },
    })).not.toBeNull();
    paint();
    expect(button("Describe your night").hasAttribute("popovertarget")).toBe(false);
  });

  it("blocks early input when a stored map ask exists before hydration", () => {
    window.history.replaceState(null, "", "/plan");
    window.sessionStorage.setItem(ASK_PLAN_DRAFT_STORAGE_KEY, JSON.stringify({
      query: "Quiet pints in Clapham", stopIds: [], stopNames: [],
      createdAt: new Date().toISOString(), origin: "map",
    }));
    paint();
    expect(button("Describe your night").hasAttribute("popovertarget")).toBe(false);
  });

  it.each(["?describe=Quiet+in+Clapham", "?query=Quiet+in+Clapham", "?occasion=quiet"])(
    "blocks early input when an address request %s exists before hydration", (search) => {
      window.history.replaceState(null, "", `/plan${search}`);
      paint();
      expect(button("Describe your night").hasAttribute("popovertarget")).toBe(false);
    },
  );

  it.each(["localStorage", "sessionStorage"] as const)("blocks the early button when %s cannot be read", (name) => {
    window.history.replaceState(null, "", "/plan");
    window.localStorage.clear();
    window.sessionStorage.clear();
    const inaccessible = vi.spyOn(window, name, "get").mockImplementation(() => {
      throw new DOMException("Storage unavailable", "SecurityError");
    });
    try {
      paint();
      expect(button("Describe your night").hasAttribute("popovertarget")).toBe(false);
    } finally {
      inaccessible.mockRestore();
    }
  });
});
